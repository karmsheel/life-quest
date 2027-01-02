/**
 * Persistent out-of-process manager for `neutts-worker(.exe)`.
 *
 * Spawns the C++ sidecar (or the E2E worker twin) with `NEUTTS_TELEMETRY=0` and
 * `DO_NOT_TRACK=1`, initialises the model lazily on first `speak`/`clone`, keeps
 * the process warm between requests, streams 24 kHz mono float32 PCM chunks, and
 * supports instant barge-in cancellation plus idle auto-shutdown and crash
 * recovery (`LAWS/VOICE.md`).
 */
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getVoiceE2eOverride } from "../e2e-overrides.ts";

export type NeuTtsWorkerCommand = { exe: string; args?: string[] };

export type NeuTtsInitConfig = {
  backbone: string;
  decoder: string;
  dataDir: string;
  threads?: number;
  encoder?: string;
};

export type NeuTtsAudioChunk = {
  pcmBase64: string;
  samples: number;
  sampleRate: number;
  chunkIndex: number;
};

export type NeuTtsSpeakRequest = {
  text: string;
  voicePath: string;
  voiceText: string;
  voiceLang: string;
  lang: string;
  seed?: number;
};

export type NeuTtsSpeakHandlers = {
  onAudio: (chunk: NeuTtsAudioChunk) => void;
  onWords?: (words: unknown[]) => void;
};

export type NeuTtsCloneRequest = {
  encoder: string;
  wavPath: string;
  outMtvPath: string;
  transcript: string;
  voiceLang: string;
};

export type NeuTtsCloneResult = { warnings: string[] };

export type NeuTtsSpeakResult = "done" | "cancelled";

const DEFAULT_IDLE_UNLOAD_MS = 300_000;

/**
 * Resolve the worker binary across packaged apps, dev bundles, and source
 * checkouts. E2E may inject a command (a Node twin) through the compiled-out
 * seam.
 */
export function resolveNeuTtsWorkerCommand(): NeuTtsWorkerCommand | null {
  const override = getVoiceE2eOverride()?.ttsWorkerCommand;
  if (override) return override;

  const exeName = process.platform === "win32" ? "neutts-worker.exe" : "neutts-worker";
  const candidates: string[] = [];
  if (typeof process.resourcesPath === "string" && process.resourcesPath) {
    candidates.push(path.join(process.resourcesPath, "neutts", exeName));
  }
  const here = path.dirname(fileURLToPath(import.meta.url));
  candidates.push(
    path.resolve(here, "../resources/neutts", exeName),
    path.resolve(here, "../../resources/neutts", exeName),
    path.resolve(here, "../../../resources/neutts", exeName),
    path.resolve(process.cwd(), "resources/neutts", exeName),
    path.resolve(process.cwd(), "apps/desktop/resources/neutts", exeName),
  );
  for (const candidate of candidates) {
    try {
      if (fs.statSync(candidate).isFile()) return { exe: candidate };
    } catch {
      // Keep looking.
    }
  }
  return null;
}

export function isNeuTtsWorkerAvailable(): boolean {
  if (getVoiceE2eOverride()?.ttsWorkerCommand) return true;
  return resolveNeuTtsWorkerCommand() !== null;
}

type PendingReply = {
  resolve: (value: Record<string, unknown>) => void;
  reject: (reason: Error) => void;
  timer: ReturnType<typeof setTimeout> | null;
};

type ActiveSpeak = {
  id: number;
  cancelled: boolean;
  resolve: (result: NeuTtsSpeakResult) => void;
  reject: (reason: Error) => void;
  handlers: NeuTtsSpeakHandlers;
};

export class NeuTtsWorkerClient {
  private readonly command: NeuTtsWorkerCommand | null | undefined;
  private child: ChildProcessWithoutNullStreams | null = null;
  private loaded = false;
  private starting: Promise<void> | null = null;
  private stdoutBuffer = "";
  private stderrTail = "";
  private nextId = 1;
  private pending = new Map<number, PendingReply>();
  private active: ActiveSpeak | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private idleUnloadMs = DEFAULT_IDLE_UNLOAD_MS;

  constructor(options?: { command?: NeuTtsWorkerCommand | null; idleUnloadMs?: number }) {
    this.command = options?.command;
    if (typeof options?.idleUnloadMs === "number") {
      this.idleUnloadMs = options.idleUnloadMs;
    }
  }

  isRunning(): boolean {
    return this.child !== null && this.child.exitCode === null;
  }

  isLoaded(): boolean {
    return this.loaded && this.isRunning();
  }

  setIdleTimeout(ms: number): void {
    if (Number.isFinite(ms) && ms >= 10_000) this.idleUnloadMs = ms;
  }

  private resolveCommand(): NeuTtsWorkerCommand | null {
    if (this.command !== undefined) return this.command;
    return resolveNeuTtsWorkerCommand();
  }

  private writeLine(payload: Record<string, unknown>): void {
    const child = this.child;
    if (!child || child.exitCode !== null || !child.stdin.writable) {
      throw new Error("NeuTTS worker is not running.");
    }
    child.stdin.write(`${JSON.stringify(payload)}\n`);
  }

  private sendCommand(
    payload: Record<string, unknown>,
    timeoutMs = 30_000,
  ): Promise<Record<string, unknown>> {
    const id = this.nextId++;
    return new Promise<Record<string, unknown>>((resolve, reject) => {
      const timer =
        timeoutMs > 0
          ? setTimeout(() => {
              this.pending.delete(id);
              reject(new Error(`NeuTTS worker timed out on "${String(payload.cmd ?? "command")}".`));
            }, timeoutMs)
          : null;
      if (timer && typeof timer.unref === "function") timer.unref();
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.writeLine({ ...payload, id });
      } catch (error) {
        if (timer) clearTimeout(timer);
        this.pending.delete(id);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  private settlePending(id: number, ok: boolean, value: unknown, error?: string): void {
    const entry = this.pending.get(id);
    if (!entry) return;
    this.pending.delete(id);
    if (entry.timer) clearTimeout(entry.timer);
    if (ok) entry.resolve((value ?? {}) as Record<string, unknown>);
    else entry.reject(new Error(error || "NeuTTS worker failed."));
  }

  private failAllPending(error: Error): void {
    for (const [id, entry] of this.pending) {
      if (entry.timer) clearTimeout(entry.timer);
      entry.reject(error);
      this.pending.delete(id);
    }
  }

  private resolveActiveCancelled(): void {
    const active = this.active;
    if (!active) return;
    this.active = null;
    active.cancelled = true;
    active.resolve("cancelled");
  }

  private attachChild(child: ChildProcessWithoutNullStreams): void {
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      this.stdoutBuffer += chunk;
      let newline = this.stdoutBuffer.indexOf("\n");
      while (newline >= 0) {
        const line = this.stdoutBuffer.slice(0, newline).trim();
        this.stdoutBuffer = this.stdoutBuffer.slice(newline + 1);
        if (line) this.handleLine(line);
        newline = this.stdoutBuffer.indexOf("\n");
      }
    });
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => {
      this.stderrTail = `${this.stderrTail}${chunk}`.slice(-4096);
    });
    child.once("error", (error) => {
      this.handleExit(-1, error.message);
    });
    child.once("exit", (code, signal) => {
      this.handleExit(code ?? -1, signal ? `signal ${signal}` : `code ${code ?? -1}`);
    });
  }

  private handleExit(code: number, reason: string): void {
    if (!this.child) return;
    this.child = null;
    this.loaded = false;
    this.starting = null;
    this.stdoutBuffer = "";
    this.clearIdleTimer();
    const detail = this.stderrTail.trim();
    const message = `NeuTTS worker exited (${reason})${detail ? `: ${detail}` : ""}.`;
    const active = this.active;
    this.active = null;
    if (active) {
      if (active.cancelled) active.resolve("cancelled");
      else active.reject(new Error(message));
    }
    this.failAllPending(new Error(message));
    this.stderrTail = "";
  }

  private handleLine(line: string): void {
    let message: Record<string, unknown>;
    try {
      const parsed = JSON.parse(line);
      if (!parsed || typeof parsed !== "object") return;
      message = parsed as Record<string, unknown>;
    } catch {
      return;
    }
    const id = typeof message.id === "number" ? message.id : null;
    const type = typeof message.type === "string" ? message.type : null;

    if (id === null) return;
    const active = this.active;

    if (type === "audio" && active && active.id === id) {
      if (active.cancelled) return;
      const pcmBase64 = typeof message.pcmBase64 === "string" ? message.pcmBase64 : "";
      if (!pcmBase64) return;
      active.handlers.onAudio({
        pcmBase64,
        samples: typeof message.samples === "number" ? message.samples : 0,
        sampleRate: typeof message.sampleRate === "number" ? message.sampleRate : 24_000,
        chunkIndex: typeof message.chunkIndex === "number" ? message.chunkIndex : 0,
      });
      return;
    }
    if (type === "words" && active && active.id === id) {
      active.handlers.onWords?.(Array.isArray(message.words) ? message.words : []);
      return;
    }
    if (type === "done") {
      if (active && active.id === id) {
        this.active = null;
        active.resolve("done");
        this.touchIdle();
      }
      return;
    }
    if (message.ok === false || type === "error") {
      const error =
        typeof message.error === "string"
          ? message.error
          : typeof message.message === "string"
            ? message.message
            : "NeuTTS worker failed.";
      if (active && active.id === id) {
        this.active = null;
        active.reject(new Error(error));
        this.touchIdle();
      } else {
        this.settlePending(id, false, null, error);
      }
      return;
    }
    this.settlePending(id, true, message);
  }

  async ensureStarted(config: NeuTtsInitConfig): Promise<void> {
    if (this.child && this.loaded) return;
    if (this.starting) {
      await this.starting;
      return;
    }
    const start = (async () => {
      const command = this.resolveCommand();
      if (!command) {
        throw new Error(
          "NeuTTS worker binary is missing (resources/neutts/neutts-worker). Reinstall LifeQuest or build native/neutts-worker.",
        );
      }
      const child = spawn(command.exe, command.args ?? [], {
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
        env: {
          ...process.env,
          NEUTTS_TELEMETRY: "0",
          DO_NOT_TRACK: "1",
        },
      }) as ChildProcessWithoutNullStreams;
      this.child = child;
      this.loaded = false;
      this.stderrTail = "";
      this.stdoutBuffer = "";
      this.attachChild(child);
      try {
        const reply = await this.sendCommand({
          cmd: "init",
          backbone: config.backbone,
          decoder: config.decoder,
          dataDir: config.dataDir,
          threads: config.threads ?? 0,
          ...(config.encoder ? { encoder: config.encoder } : {}),
        });
        if (reply.ok !== true) {
          throw new Error(String(reply.error ?? "NeuTTS worker init failed."));
        }
        this.loaded = true;
      } catch (error) {
        try {
          child.kill();
        } catch {
          // Ignore a child that already exited.
        }
        if (this.child === child) {
          this.child = null;
          this.loaded = false;
        }
        throw error instanceof Error ? error : new Error(String(error));
      }
    })();
    this.starting = start;
    try {
      await start;
    } finally {
      if (this.starting === start) this.starting = null;
    }
  }

  speak(
    request: NeuTtsSpeakRequest,
    handlers: NeuTtsSpeakHandlers,
  ): Promise<NeuTtsSpeakResult> {
    if (this.active) {
      return Promise.reject(new Error("NeuTTS worker is already speaking."));
    }
    const id = this.nextId++;
    return new Promise<NeuTtsSpeakResult>((resolve, reject) => {
      this.active = { id, cancelled: false, resolve, reject, handlers };
      try {
        this.writeLine({
          id,
          cmd: "speak",
          text: request.text,
          voicePath: request.voicePath,
          voiceText: request.voiceText,
          voiceLang: request.voiceLang,
          lang: request.lang,
          seed: request.seed ?? 0,
        });
      } catch (error) {
        this.active = null;
        reject(error instanceof Error ? error : new Error(String(error)));
        return;
      }
      this.clearIdleTimer();
    });
  }

  cancel(): void {
    const active = this.active;
    if (active) {
      active.cancelled = true;
      this.active = null;
      try {
        this.writeLine({ id: this.nextId++, cmd: "cancel" });
      } catch {
        // A dead worker cannot cancel; resolve cancelled regardless so the
        // caller's barge-in does not hang.
      }
      active.resolve("cancelled");
      this.touchIdle();
      return;
    }
    if (this.child && this.isRunning()) {
      try {
        this.writeLine({ id: this.nextId++, cmd: "cancel" });
      } catch {
        // Ignore.
      }
    }
  }

  async clone(request: NeuTtsCloneRequest): Promise<NeuTtsCloneResult> {
    const reply = await this.sendCommand(
      {
        cmd: "clone",
        encoder: request.encoder,
        wavPath: request.wavPath,
        outMtvPath: request.outMtvPath,
        transcript: request.transcript,
        voiceLang: request.voiceLang,
      },
      180_000,
    );
    if (reply.ok !== true) {
      throw new Error(String(reply.error ?? "NeuTTS voice clone failed."));
    }
    const warnings = Array.isArray(reply.warnings)
      ? reply.warnings.filter((item): item is string => typeof item === "string")
      : [];
    this.touchIdle();
    return { warnings };
  }

  async ping(): Promise<boolean> {
    if (!this.isRunning()) return false;
    try {
      const reply = await this.sendCommand({ cmd: "ping" }, 5000);
      return reply.ok === true;
    } catch {
      return false;
    }
  }

  private clearIdleTimer(): void {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }

  private clearIdle(): void {
    this.clearIdleTimer();
  }

  touchIdle(): void {
    this.clearIdleTimer();
    if (!this.child || this.active) return;
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      if (!this.active) void this.shutdown();
    }, this.idleUnloadMs);
    if (typeof this.idleTimer.unref === "function") this.idleTimer.unref();
  }

  async shutdown(): Promise<void> {
    this.clearIdle();
    const child = this.child;
    this.resolveActiveCancelled();
    this.failAllPending(new Error("NeuTTS worker shut down."));
    this.loaded = false;
    if (!child || child.exitCode !== null) {
      if (this.child === child) this.child = null;
      return;
    }
    try {
      this.writeLine({ id: this.nextId++, cmd: "quit" });
    } catch {
      // Fall through to the timeout/kill below.
    }
    await new Promise<void>((resolve) => {
      if (child.exitCode !== null) {
        resolve();
        return;
      }
      let finished = false;
      const finish = () => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(() => {
        try {
          child.kill();
        } catch {
          // Ignore.
        }
        finish();
      }, 800);
      child.once("exit", finish);
    });
    if (this.child === child) {
      this.child = null;
      this.loaded = false;
    }
  }
}
