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
  ttsStatus: "phase-2-planned";
};

export type VoiceServiceOptions = {
  userDataDir: string;
  wasmDir?: string;
  workerScriptPath?: string;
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
  private readonly wasmDir: string;
  private readonly workerScriptPath: string | null;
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

  constructor(options: VoiceServiceOptions) {
    this.settingsStore = createVoiceSettingsStore(options.userDataDir);
    this.models = new VoiceModelManager(options.userDataDir);
    this.wasmDir = options.wasmDir ?? resolveDefaultTinyAsrWasmDir();
    this.workerScriptPath =
      options.workerScriptPath ?? resolveDefaultWorkerScript();
    this.onEvent = options.onEvent;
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
    const [settings, packs] = await Promise.all([
      this.settingsStore.read(),
      this.models.listPacks(),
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
      ttsStatus: "phase-2-planned",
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

  async shutdown(): Promise<void> {
    await this.unloadRuntime();
  }
}
