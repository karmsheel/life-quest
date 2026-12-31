/**
 * TypeScript wrapper over Telegram's TinyASR WebAssembly runtime
 * (`tinyasr-relaxed.wasm` with baseline `tinyasr.wasm` fallback).
 *
 * Designed to run inside Electron main's dedicated `worker_threads` worker (or
 * directly in Node during E2E engine tests) so renderer CSP stays locked down.
 */
import fs from "node:fs";
import path from "node:path";

export type TinyAsrWord = {
  text: string;
  start?: number;
  end?: number;
  join?: boolean;
};

export type TinyAsrEvent =
  | { type: "commit"; words: TinyAsrWord[] }
  | { type: "replace"; words: TinyAsrWord[] }
  | { type: "partial"; open?: TinyAsrWord[]; tail?: TinyAsrWord[] }
  | { type: "eou"; at: number; p: number };

export type TinyAsrContextBias = {
  title?: string;
  description?: string;
  caption?: string;
  score?: number;
};

export type TinyAsrSessionUpdate = {
  committedText: string;
  partialText: string;
  eou?: { at: number; p: number };
};

interface WasmMemory {
  readonly buffer: ArrayBuffer;
}

interface WasmNamespace {
  Module: new (bytes: Uint8Array) => object;
  Instance: new (
    module: object,
    imports?: Record<string, Record<string, unknown>>,
  ) => { exports: Record<string, unknown> };
}

function getWebAssembly(): WasmNamespace {
  const wasm = (globalThis as unknown as { WebAssembly?: WasmNamespace })
    .WebAssembly;
  if (!wasm) {
    throw new Error("WebAssembly is not available in this runtime.");
  }
  return wasm;
}

interface TinyAsrExports {
  memory: WasmMemory;
  tinyasr_version(): number;
  tinyasr_alloc(n: number): number;
  tinyasr_dealloc(ptr: number, n: number): void;
  tinyasr_clock(): number;
  tinyasr_load(
    asrPtr: number,
    asrLen: number,
    vadPtr: number,
    vadLen: number,
    errPtr: number,
    errLen: number,
  ): number;
  tinyasr_set_para(
    model: number,
    paraPtr: number,
    paraLen: number,
    errPtr: number,
    errLen: number,
  ): number;
  tinyasr_free(model: number): void;
  tinyasr_lang_count(model: number): number;
  tinyasr_lang(model: number, index: number): number;
  tinyasr_session_new(
    model: number,
    langPtr: number,
    clockFn: number,
    beam: number,
    lowCpu: number,
    errPtr: number,
    errLen: number,
  ): number;
  tinyasr_session_set_context(
    session: number,
    titlePtr: number,
    descPtr: number,
    captionPtr: number,
    score: number,
  ): void;
  tinyasr_session_push(session: number, pcmPtr: number, count: number): number;
  tinyasr_session_finish(session: number): number;
  tinyasr_session_free(session: number): void;
  tinyasr_file_new(
    model: number,
    langPtr: number,
    beam: number,
    errPtr: number,
    errLen: number,
  ): number;
  tinyasr_file_set_context(
    file: number,
    titlePtr: number,
    descPtr: number,
    captionPtr: number,
    score: number,
  ): void;
  tinyasr_file_push(file: number, pcmPtr: number, count: number): void;
  tinyasr_file_finish(file: number): void;
  tinyasr_file_next(file: number): number;
  tinyasr_file_lang(file: number): number;
  tinyasr_file_free(file: number): void;
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

/**
 * Join TinyASR word tokens cleanly, respecting `join: true` and paragraph
 * breaks (`\n`, `\n\n`) inserted by `tinypar`.
 */
export function joinTinyAsrWords(words: readonly TinyAsrWord[]): string {
  let out = "";
  for (const word of words) {
    const token = word.text ?? "";
    if (!token) continue;
    if (out.length === 0) {
      out = token;
      continue;
    }
    if (
      word.join ||
      token.startsWith("\n") ||
      out.endsWith("\n") ||
      out.endsWith(" ")
    ) {
      out += token;
    } else {
      out += ` ${token}`;
    }
  }
  return out.trim();
}

export class TinyAsrWasmEngine {
  private readonly ex: TinyAsrExports;
  private readonly variant: "relaxed" | "baseline";
  private readonly models = new Map<string, number>();
  private activeSession = 0;
  private committedWords: TinyAsrWord[] = [];
  private partialWords: TinyAsrWord[] = [];

  private constructor(ex: TinyAsrExports, variant: "relaxed" | "baseline") {
    this.ex = ex;
    this.variant = variant;
  }

  static instantiateFromDir(wasmDir: string): TinyAsrWasmEngine {
    const relaxedPath = path.join(wasmDir, "tinyasr-relaxed.wasm");
    const baselinePath = path.join(wasmDir, "tinyasr.wasm");
    const now = () => performance.now() / 1000;

    const wasm = getWebAssembly();

    if (fs.existsSync(relaxedPath)) {
      try {
        const bytes = fs.readFileSync(relaxedPath);
        const mod = new wasm.Module(bytes);
        const inst = new wasm.Instance(mod, { env: { now } });
        return new TinyAsrWasmEngine(
          inst.exports as unknown as TinyAsrExports,
          "relaxed",
        );
      } catch {
        // Fall back to baseline SIMD128 build when host CPU/V8 lacks relaxed SIMD.
      }
    }

    if (!fs.existsSync(baselinePath)) {
      throw new Error(
        `TinyASR WebAssembly runtime not found in ${wasmDir}.`,
      );
    }
    const bytes = fs.readFileSync(baselinePath);
    const mod = new wasm.Module(bytes);
    const inst = new wasm.Instance(mod, { env: { now } });
    return new TinyAsrWasmEngine(
      inst.exports as unknown as TinyAsrExports,
      "baseline",
    );
  }

  getVariant(): "relaxed" | "baseline" {
    return this.variant;
  }

  getVersion(): number {
    return this.ex.tinyasr_version();
  }

  private memU8(): Uint8Array {
    return new Uint8Array(this.ex.memory.buffer);
  }

  private readCStr(ptr: number): string {
    if (!ptr) return "";
    const mem = this.memU8();
    let end = ptr;
    while (end < mem.length && mem[end] !== 0) end += 1;
    return textDecoder.decode(mem.subarray(ptr, end));
  }

  private allocBytes(bytes: Uint8Array): [number, number] {
    const len = bytes.byteLength;
    const ptr = this.ex.tinyasr_alloc(len);
    if (!ptr) throw new Error("TinyASR WASM allocation failed.");
    this.memU8().set(bytes, ptr);
    return [ptr, len];
  }

  private allocCStr(text: string): [number, number] {
    return this.allocBytes(textEncoder.encode(`${text}\0`));
  }

  private freeAlloc([ptr, len]: [number, number]): void {
    if (ptr) this.ex.tinyasr_dealloc(ptr, len);
  }

  private withPcm<T>(pcm: Float32Array, fn: (ptr: number) => T): T {
    const byteLen = pcm.length * 4;
    const ptr = this.ex.tinyasr_alloc(byteLen);
    if (!ptr) throw new Error("TinyASR WASM PCM allocation failed.");
    try {
      new Float32Array(this.ex.memory.buffer, ptr, pcm.length).set(pcm);
      return fn(ptr);
    } finally {
      this.ex.tinyasr_dealloc(ptr, byteLen);
    }
  }

  hasModel(packId: string): boolean {
    return this.models.has(packId);
  }

  loadModel(
    packId: string,
    asrBytes: Uint8Array,
    vadBytes: Uint8Array,
    paraBytes?: Uint8Array | null,
  ): { languages: string[] } {
    const existing = this.models.get(packId);
    if (existing) {
      return { languages: this.listModelLanguages(existing) };
    }

    const asrAlloc = this.allocBytes(asrBytes);
    const vadAlloc = this.allocBytes(vadBytes);
    const errLen = 512;
    const errPtr = this.ex.tinyasr_alloc(errLen);
    let modelPtr = 0;

    try {
      this.memU8()[errPtr] = 0;
      modelPtr = this.ex.tinyasr_load(
        asrAlloc[0],
        asrAlloc[1],
        vadAlloc[0],
        vadAlloc[1],
        errPtr,
        errLen,
      );
      const errMsg = this.readCStr(errPtr);
      if (!modelPtr) {
        throw new Error(errMsg || `TinyASR failed to load model ${packId}.`);
      }
    } finally {
      this.freeAlloc(asrAlloc);
      this.freeAlloc(vadAlloc);
      this.ex.tinyasr_dealloc(errPtr, errLen);
    }

    if (paraBytes && paraBytes.byteLength > 0) {
      const paraAlloc = this.allocBytes(paraBytes);
      const pErrPtr = this.ex.tinyasr_alloc(errLen);
      try {
        this.memU8()[pErrPtr] = 0;
        this.ex.tinyasr_set_para(
          modelPtr,
          paraAlloc[0],
          paraAlloc[1],
          pErrPtr,
          errLen,
        );
      } finally {
        this.freeAlloc(paraAlloc);
        this.ex.tinyasr_dealloc(pErrPtr, errLen);
      }
    }

    this.models.set(packId, modelPtr);
    return { languages: this.listModelLanguages(modelPtr) };
  }

  private listModelLanguages(modelPtr: number): string[] {
    const count = this.ex.tinyasr_lang_count(modelPtr);
    const langs: string[] = [];
    for (let i = 0; i < count; i += 1) {
      const lang = this.readCStr(this.ex.tinyasr_lang(modelPtr, i));
      if (lang) langs.push(lang);
    }
    return langs;
  }

  private applyContext(
    kind: "session" | "file",
    handle: number,
    context?: TinyAsrContextBias,
  ): void {
    if (!context) return;
    const title = context.title?.trim() ?? "";
    const description = context.description?.trim() ?? "";
    const caption = context.caption?.trim() ?? "";
    if (!title && !description && !caption) return;

    const titleAlloc = title ? this.allocCStr(title) : null;
    const descAlloc = description ? this.allocCStr(description) : null;
    const capAlloc = caption ? this.allocCStr(caption) : null;
    const score =
      typeof context.score === "number" && Number.isFinite(context.score)
        ? context.score
        : 0;
    try {
      if (kind === "session") {
        this.ex.tinyasr_session_set_context(
          handle,
          titleAlloc ? titleAlloc[0] : 0,
          descAlloc ? descAlloc[0] : 0,
          capAlloc ? capAlloc[0] : 0,
          score,
        );
      } else {
        this.ex.tinyasr_file_set_context(
          handle,
          titleAlloc ? titleAlloc[0] : 0,
          descAlloc ? descAlloc[0] : 0,
          capAlloc ? capAlloc[0] : 0,
          score,
        );
      }
    } finally {
      if (titleAlloc) this.freeAlloc(titleAlloc);
      if (descAlloc) this.freeAlloc(descAlloc);
      if (capAlloc) this.freeAlloc(capAlloc);
    }
  }

  transcribeFile(
    packId: string,
    pcm16k: Float32Array,
    language: string,
    options?: { beam?: number; context?: TinyAsrContextBias },
  ): { text: string; words: TinyAsrWord[]; language: string; durationMs: number; rtf: number } {
    const modelPtr = this.models.get(packId);
    if (!modelPtr) {
      throw new Error(`TinyASR model "${packId}" is not loaded.`);
    }

    const started = performance.now();
    const beam = options?.beam ?? 1;
    const langAlloc = this.allocCStr(language);
    const errLen = 512;
    const errPtr = this.ex.tinyasr_alloc(errLen);
    let filePtr = 0;

    try {
      this.memU8()[errPtr] = 0;
      filePtr = this.ex.tinyasr_file_new(
        modelPtr,
        langAlloc[0],
        beam,
        errPtr,
        errLen,
      );
      const errMsg = this.readCStr(errPtr);
      if (!filePtr) {
        throw new Error(
          errMsg || `TinyASR could not start file recognition for "${language}".`,
        );
      }
    } finally {
      this.freeAlloc(langAlloc);
      this.ex.tinyasr_dealloc(errPtr, errLen);
    }

    const words: TinyAsrWord[] = [];
    const drain = () => {
      for (;;) {
        const jsonPtr = this.ex.tinyasr_file_next(filePtr);
        if (!jsonPtr) break;
        const raw = this.readCStr(jsonPtr);
        if (!raw) continue;
        const chunk = JSON.parse(raw) as TinyAsrWord[];
        if (Array.isArray(chunk)) words.push(...chunk);
      }
    };

    try {
      this.applyContext("file", filePtr, options?.context);
      const CHUNK_SAMPLES = 80_000; // 5 seconds at 16 kHz
      for (let off = 0; off < pcm16k.length; off += CHUNK_SAMPLES) {
        const slice = pcm16k.subarray(
          off,
          Math.min(off + CHUNK_SAMPLES, pcm16k.length),
        );
        this.withPcm(slice, (ptr) => {
          this.ex.tinyasr_file_push(filePtr, ptr, slice.length);
        });
        drain();
      }
      this.ex.tinyasr_file_finish(filePtr);
      drain();
      const resolvedLang = this.readCStr(this.ex.tinyasr_file_lang(filePtr)) || language;
      const elapsedMs = performance.now() - started;
      const audioSec = pcm16k.length / 16_000;
      return {
        text: joinTinyAsrWords(words),
        words,
        language: resolvedLang,
        durationMs: Math.round(elapsedMs),
        rtf: audioSec > 0 ? elapsedMs / 1000 / audioSec : 0,
      };
    } finally {
      this.ex.tinyasr_file_free(filePtr);
    }
  }

  startSession(
    packId: string,
    language: string,
    options?: { beam?: number; context?: TinyAsrContextBias },
  ): void {
    this.abortSession();
    const modelPtr = this.models.get(packId);
    if (!modelPtr) {
      throw new Error(`TinyASR model "${packId}" is not loaded.`);
    }

    const beam = options?.beam ?? 1;
    const langAlloc = this.allocCStr(language);
    const errLen = 512;
    const errPtr = this.ex.tinyasr_alloc(errLen);
    let sessionPtr = 0;

    try {
      this.memU8()[errPtr] = 0;
      sessionPtr = this.ex.tinyasr_session_new(
        modelPtr,
        langAlloc[0],
        this.ex.tinyasr_clock(),
        beam,
        0,
        errPtr,
        errLen,
      );
      const errMsg = this.readCStr(errPtr);
      if (!sessionPtr) {
        throw new Error(
          errMsg || `TinyASR could not start live session for "${language}".`,
        );
      }
    } finally {
      this.freeAlloc(langAlloc);
      this.ex.tinyasr_dealloc(errPtr, errLen);
    }

    this.activeSession = sessionPtr;
    this.committedWords = [];
    this.partialWords = [];
    this.applyContext("session", sessionPtr, options?.context);
  }

  private applySessionEvents(rawJson: string): TinyAsrSessionUpdate {
    let eou: { at: number; p: number } | undefined;
    if (rawJson) {
      const events = JSON.parse(rawJson) as TinyAsrEvent[];
      if (Array.isArray(events)) {
        for (const ev of events) {
          if (ev.type === "commit" && Array.isArray(ev.words)) {
            this.committedWords.push(...ev.words);
          } else if (ev.type === "replace" && Array.isArray(ev.words)) {
            this.committedWords = [...ev.words];
            this.partialWords = [];
          } else if (ev.type === "partial") {
            const open = Array.isArray(ev.open) ? ev.open : [];
            const tail = Array.isArray(ev.tail) ? ev.tail : [];
            this.partialWords = [...open, ...tail];
          } else if (ev.type === "eou") {
            eou = { at: ev.at, p: ev.p };
          }
        }
      }
    }
    return {
      committedText: joinTinyAsrWords(this.committedWords),
      partialText: joinTinyAsrWords(this.partialWords),
      ...(eou ? { eou } : {}),
    };
  }

  pushSessionPcm(pcm16k: Float32Array): TinyAsrSessionUpdate {
    if (!this.activeSession) {
      throw new Error("No active TinyASR live session.");
    }
    const jsonPtr = this.withPcm(pcm16k, (ptr) =>
      this.ex.tinyasr_session_push(this.activeSession, ptr, pcm16k.length),
    );
    return this.applySessionEvents(this.readCStr(jsonPtr));
  }

  finishSession(): TinyAsrSessionUpdate {
    if (!this.activeSession) {
      return {
        committedText: joinTinyAsrWords(this.committedWords),
        partialText: "",
      };
    }
    const sessionPtr = this.activeSession;
    this.activeSession = 0;
    try {
      const jsonPtr = this.ex.tinyasr_session_finish(sessionPtr);
      const result = this.applySessionEvents(this.readCStr(jsonPtr));
      return {
        committedText: result.committedText,
        partialText: "",
        ...(result.eou ? { eou: result.eou } : {}),
      };
    } finally {
      this.ex.tinyasr_session_free(sessionPtr);
      this.partialWords = [];
    }
  }

  abortSession(): void {
    if (!this.activeSession) return;
    const sessionPtr = this.activeSession;
    this.activeSession = 0;
    this.ex.tinyasr_session_free(sessionPtr);
    this.committedWords = [];
    this.partialWords = [];
  }

  dispose(): void {
    this.abortSession();
    for (const modelPtr of this.models.values()) {
      this.ex.tinyasr_free(modelPtr);
    }
    this.models.clear();
  }
}
