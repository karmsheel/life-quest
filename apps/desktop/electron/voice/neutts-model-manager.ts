/**
 * On-disk NeuTTS Mini 1 model store & downloader
 * (`userData/voice-models/neutts-mini-1/`).
 *
 * Downloads the gated GGUF weights and `SHA256SUMS` from
 * `https://huggingface.co/neuphonic/neutts-mini-1` through `secretFetch` bound
 * to the endpoint, verifies every SHA-256 digest BEFORE the atomic rename into
 * place, and never stores anything inside the vault (`LAWS/VOICE.md`,
 * `LAWS/SECRETS.md`).
 */
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { secretFetch } from "../secret-transport.ts";
import {
  NEUTTS_BACKBONE_FILE,
  NEUTTS_DECODER_FILE,
  NEUTTS_ENCODER_FILE,
  NEUTTS_HF_ORIGIN,
  NEUTTS_MODEL_BASE_URL,
  NEUTTS_MODEL_FILES,
  NEUTTS_PROGRESS_ID,
  NEUTTS_STOCK_VOICES,
  NEUTTS_STOCK_VOICE_BASE_URL,
  findNeuTtsStockVoice,
  resolveNeuTtsModelUrl,
  resolveNeuTtsStockVoiceUrl,
} from "./neutts-catalog.ts";
import type { VoiceDownloadProgress } from "./voice-model-manager.ts";

export type NeuTtsStockVoiceView = {
  id: string;
  label: string;
  language: string;
  transcript: string;
  file: string;
  installed: boolean;
};

export type NeuTtsCustomVoiceMeta = {
  id: string;
  label: string;
  language: string;
  transcript: string;
  file: string;
  createdAt: string;
};

export type NeuTtsCustomVoiceView = NeuTtsCustomVoiceMeta;

export type ResolvedNeuTtsVoice = {
  id: string;
  label: string;
  language: string;
  transcript: string;
  path: string;
  kind: "stock" | "custom";
};

export type NeuTtsModelStatus = {
  installed: boolean;
  cloningInstalled: boolean;
  encodingsInstalled: number;
};

export type InstallNeuTtsModelsOptions = {
  includeCloning?: boolean;
  /** Base directory containing SHA256SUMS + GGUF files. */
  baseUrl?: string;
  /** Origin that must match `baseUrl` (and the token binding). */
  endpointBase?: string;
  /** Endpoint the Hugging Face token was entered for. */
  boundEndpoint?: string;
  stockVoiceBaseUrl?: string;
  getHfToken?: () => Promise<string | null>;
  onProgress?: (progress: VoiceDownloadProgress) => void;
  /**
   * Override plain-fetch used for public stock `.mtv` voices (tests only). The
   * model files themselves always use `secretFetch`.
   */
  fetchImpl?: typeof fetch;
};

const SAFE_ID = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;

function baseName(file: string): string {
  const clean = file.trim().replace(/^\.\//, "");
  return clean.split(/[\\/]/).pop() ?? clean;
}

/** Parse a `sha256sum` file (`<hex>  <name>` per line) into basename → hex. */
export function parseNeuTtsSha256Sums(text: string): Map<string, string> {
  const sums = new Map<string, string>();
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const match = /^([a-fA-F0-9]{64})\s+\*?(.+)$/.exec(line);
    if (!match) continue;
    sums.set(baseName(match[2]!), match[1]!.toLowerCase());
  }
  return sums;
}

/** Shipped voice dir candidates (`resources/neutts/voices`) when bundled. */
export function resolveDefaultNeuTtsResourceDir(): string {
  const candidates: string[] = [];
  if (typeof process.resourcesPath === "string" && process.resourcesPath) {
    candidates.push(path.join(process.resourcesPath, "neutts"));
  }
  const here = path.dirname(fileURLToPath(import.meta.url));
  candidates.push(
    path.resolve(here, "../resources/neutts"),
    path.resolve(here, "../../resources/neutts"),
    path.resolve(here, "../../../resources/neutts"),
    path.resolve(process.cwd(), "resources/neutts"),
    path.resolve(process.cwd(), "apps/desktop/resources/neutts"),
  );
  for (const dir of candidates) {
    if (path.basename(dir) === "neutts") return dir;
  }
  return candidates[0]!;
}

export class NeuTtsModelManager {
  readonly modelsDir: string;
  readonly customVoicesDir: string;
  private readonly bundledVoicesDir: string | null;

  constructor(userDataDir: string, options?: { bundledVoicesDir?: string | null }) {
    this.modelsDir = path.join(userDataDir, "voice-models", "neutts-mini-1");
    this.customVoicesDir = path.join(this.modelsDir, "custom-voices");
    this.bundledVoicesDir =
      options?.bundledVoicesDir === undefined
        ? path.join(resolveDefaultNeuTtsResourceDir(), "voices")
        : options.bundledVoicesDir;
  }

  getModelsDir(): string {
    return this.modelsDir;
  }

  getCustomVoicesDir(): string {
    return this.customVoicesDir;
  }

  private async fileSize(filePath: string): Promise<number | null> {
    try {
      const stat = await fs.stat(filePath);
      return stat.isFile() && stat.size > 0 ? stat.size : null;
    } catch {
      return null;
    }
  }

  private async modelFileSize(fileName: string): Promise<number | null> {
    return this.fileSize(path.join(this.modelsDir, fileName));
  }

  private async voiceFilePath(file: string): Promise<string | null> {
    if (this.bundledVoicesDir) {
      const bundled = path.join(this.bundledVoicesDir, file);
      if ((await this.fileSize(bundled)) !== null) return bundled;
    }
    const local = path.join(this.modelsDir, file);
    if ((await this.fileSize(local)) !== null) return local;
    return null;
  }

  async isInstalled(): Promise<boolean> {
    const backbone = await this.modelFileSize(NEUTTS_BACKBONE_FILE);
    const decoder = await this.modelFileSize(NEUTTS_DECODER_FILE);
    return backbone !== null && decoder !== null;
  }

  async hasCloningEncoder(): Promise<boolean> {
    return (await this.modelFileSize(NEUTTS_ENCODER_FILE)) !== null;
  }

  async getStatus(): Promise<NeuTtsModelStatus> {
    const [installed, cloningInstalled, stockVoices] = await Promise.all([
      this.isInstalled(),
      this.hasCloningEncoder(),
      this.listStockVoices(),
    ]);
    return {
      installed,
      cloningInstalled,
      encodingsInstalled: stockVoices.filter((voice) => voice.installed).length,
    };
  }

  async listStockVoices(): Promise<NeuTtsStockVoiceView[]> {
    const views: NeuTtsStockVoiceView[] = [];
    for (const voice of NEUTTS_STOCK_VOICES) {
      const path = await this.voiceFilePath(voice.file);
      views.push({
        id: voice.id,
        label: voice.label,
        language: voice.language,
        transcript: voice.transcript,
        file: voice.file,
        installed: path !== null,
      });
    }
    return views;
  }

  async listCustomVoices(): Promise<NeuTtsCustomVoiceMeta[]> {
    let entries: string[] = [];
    try {
      entries = await fs.readdir(this.customVoicesDir);
    } catch {
      return [];
    }
    const voices: NeuTtsCustomVoiceMeta[] = [];
    for (const entry of entries) {
      if (!entry.endsWith(".json")) continue;
      try {
        const raw = await fs.readFile(path.join(this.customVoicesDir, entry), "utf8");
        const parsed = JSON.parse(raw) as Partial<NeuTtsCustomVoiceMeta>;
        if (
          typeof parsed.id !== "string" ||
          !SAFE_ID.test(parsed.id) ||
          typeof parsed.file !== "string" ||
          typeof parsed.label !== "string" ||
          typeof parsed.language !== "string" ||
          typeof parsed.transcript !== "string" ||
          typeof parsed.createdAt !== "string"
        ) {
          continue;
        }
        if (baseName(parsed.file) !== parsed.file) continue;
        if ((await this.fileSize(path.join(this.customVoicesDir, parsed.file))) === null) {
          continue;
        }
        voices.push({
          id: parsed.id,
          label: parsed.label,
          language: parsed.language,
          transcript: parsed.transcript,
          file: parsed.file,
          createdAt: parsed.createdAt,
        });
      } catch {
        // A corrupt metadata file is skipped, not deleted.
      }
    }
    voices.sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0));
    return voices;
  }

  async saveCustomVoiceMeta(meta: NeuTtsCustomVoiceMeta): Promise<NeuTtsCustomVoiceView> {
    if (!SAFE_ID.test(meta.id)) {
      throw new Error(`Invalid cloned voice id "${meta.id}".`);
    }
    if (baseName(meta.file) !== meta.file) {
      throw new Error(`Invalid cloned voice file "${meta.file}".`);
    }
    await fs.mkdir(this.customVoicesDir, { recursive: true });
    const metaPath = path.join(this.customVoicesDir, `${meta.id}.json`);
    const tmp = `${metaPath}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(tmp, `${JSON.stringify(meta, null, 2)}\n`, "utf8");
    await fs.rename(tmp, metaPath);
    return { ...meta };
  }

  async deleteCustomVoice(voiceId: string): Promise<boolean> {
    if (!SAFE_ID.test(voiceId)) return false;
    const metaPath = path.join(this.customVoicesDir, `${voiceId}.json`);
    let existed = false;
    try {
      const raw = await fs.readFile(metaPath, "utf8");
      existed = true;
      const parsed = JSON.parse(raw) as Partial<NeuTtsCustomVoiceMeta>;
      if (typeof parsed.file === "string" && baseName(parsed.file) === parsed.file) {
        await fs.rm(path.join(this.customVoicesDir, parsed.file), { force: true });
      }
    } catch {
      // Metadata may be absent; still remove the fixed .mtv name below.
    }
    await fs.rm(metaPath, { force: true });
    await fs.rm(path.join(this.customVoicesDir, `${voiceId}.mtv`), { force: true });
    return existed;
  }

  async resolveVoice(voiceId: string): Promise<ResolvedNeuTtsVoice | null> {
    const custom = (await this.listCustomVoices()).find((voice) => voice.id === voiceId);
    if (custom) {
      const customPath = path.join(this.customVoicesDir, custom.file);
      if ((await this.fileSize(customPath)) !== null) {
        return {
          id: custom.id,
          label: custom.label,
          language: custom.language,
          transcript: custom.transcript,
          path: customPath,
          kind: "custom",
        };
      }
    }
    const stock = findNeuTtsStockVoice(voiceId);
    if (!stock) return null;
    const stockPath = await this.voiceFilePath(stock.file);
    if (!stockPath) return null;
    return {
      id: stock.id,
      label: stock.label,
      language: stock.language,
      transcript: stock.transcript,
      path: stockPath,
      kind: "stock",
    };
  }

  async resolveStockVoicePath(voiceId: string): Promise<string | null> {
    const stock = findNeuTtsStockVoice(voiceId);
    if (!stock) return null;
    return this.voiceFilePath(stock.file);
  }

  private async downloadViaSecretFetch(options: {
    file: string;
    url: string;
    expectedSha256: string;
    expectedBytes: number;
    endpointBase: string;
    boundEndpoint: string;
    getHfToken?: () => Promise<string | null>;
    onProgress?: (progress: VoiceDownloadProgress) => void;
  }): Promise<{ bytes: number; sha256: string }> {
    await fs.mkdir(this.modelsDir, { recursive: true });
    const { file, url, expectedSha256, onProgress } = options;

    onProgress?.({
      packId: NEUTTS_PROGRESS_ID,
      file,
      phase: "downloading",
      receivedBytes: 0,
      totalBytes: options.expectedBytes,
      percent: 0,
    });

    const response = await secretFetch({
      url,
      endpointBase: options.endpointBase,
      binding: {
        boundEndpoint: options.boundEndpoint,
        resolveSecret: async () => (await options.getHfToken?.()) ?? null,
      },
      init: { method: "GET", headers: { Accept: "application/octet-stream" } },
    });

    if (!response.ok) {
      if (response.status === 401 || response.status === 403) {
        throw new Error(
          `Failed to download ${file} (HTTP ${response.status}). Accept the NeuTTS Mini 1 terms at https://huggingface.co/neuphonic/neutts-mini-1 and save a read-only Hugging Face token in Settings → Voice.`,
        );
      }
      throw new Error(`Failed to download ${file} (HTTP ${response.status}).`);
    }

    const headerLen = Number(response.headers.get("content-length") ?? "0");
    const totalBytes =
      Number.isFinite(headerLen) && headerLen > 0 ? headerLen : options.expectedBytes;

    const partPath = path.join(
      this.modelsDir,
      `${file}.${process.pid}.${Date.now()}.part`,
    );
    const handle = await fs.open(partPath, "w");
    const hash = crypto.createHash("sha256");
    let receivedBytes = 0;
    let lastReport = 0;
    try {
      if (response.body) {
        const reader = response.body.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value || value.byteLength === 0) continue;
          await handle.write(value);
          hash.update(value);
          receivedBytes += value.byteLength;
          const now = Date.now();
          if (now - lastReport >= 120 || receivedBytes >= totalBytes) {
            lastReport = now;
            onProgress?.({
              packId: NEUTTS_PROGRESS_ID,
              file,
              phase: "downloading",
              receivedBytes,
              totalBytes,
              percent:
                totalBytes > 0
                  ? Math.min(95, Math.round((receivedBytes / totalBytes) * 95))
                  : 0,
            });
          }
        }
      } else {
        const buf = new Uint8Array(await response.arrayBuffer());
        await handle.write(buf);
        hash.update(buf);
        receivedBytes = buf.byteLength;
      }
    } catch (error) {
      await handle.close().catch(() => undefined);
      await fs.rm(partPath, { force: true }).catch(() => undefined);
      throw error;
    }
    await handle.close();

    onProgress?.({
      packId: NEUTTS_PROGRESS_ID,
      file,
      phase: "verifying",
      receivedBytes,
      totalBytes,
      percent: 98,
    });

    const actual = hash.digest("hex");
    if (actual !== expectedSha256.toLowerCase()) {
      await fs.rm(partPath, { force: true });
      throw new Error(
        `SHA-256 mismatch for ${file}: expected ${expectedSha256.toLowerCase()}, got ${actual}. The download was corrupted or tampered with and was discarded.`,
      );
    }

    const destPath = path.join(this.modelsDir, file);
    await fs.rename(partPath, destPath);

    onProgress?.({
      packId: NEUTTS_PROGRESS_ID,
      file,
      phase: "done",
      receivedBytes,
      totalBytes,
      percent: 100,
    });

    return { bytes: receivedBytes, sha256: actual };
  }

  async installModels(options?: InstallNeuTtsModelsOptions): Promise<NeuTtsModelStatus> {
    const baseUrl = options?.baseUrl ?? NEUTTS_MODEL_BASE_URL;
    const endpointBase = options?.endpointBase ?? NEUTTS_HF_ORIGIN;
    const boundEndpoint = options?.boundEndpoint ?? NEUTTS_HF_ORIGIN;
    const stockVoiceBaseUrl = options?.stockVoiceBaseUrl ?? NEUTTS_STOCK_VOICE_BASE_URL;
    const onProgress = options?.onProgress;
    const fetcher = options?.fetchImpl ?? fetch;

    await fs.mkdir(this.modelsDir, { recursive: true });

    // 1. Fetch & parse SHA256SUMS first — no file is accepted without a digest.
    const sumsResponse = await secretFetch({
      url: resolveNeuTtsModelUrl(baseUrl, "SHA256SUMS"),
      endpointBase,
      binding: {
        boundEndpoint,
        resolveSecret: async () => (await options?.getHfToken?.()) ?? null,
      },
      init: { method: "GET" },
    });
    if (!sumsResponse.ok) {
      throw new Error(
        sumsResponse.status === 401 || sumsResponse.status === 403
          ? `Failed to fetch SHA256SUMS (HTTP ${sumsResponse.status}). Accept the NeuTTS Mini 1 terms at https://huggingface.co/neuphonic/neutts-mini-1 and save a read-only Hugging Face token in Settings → Voice.`
          : `Failed to fetch SHA256SUMS (HTTP ${sumsResponse.status}).`,
      );
    }
    const sumsText = await sumsResponse.text();
    const sums = parseNeuTtsSha256Sums(sumsText);
    if (sums.size === 0) {
      throw new Error("SHA256SUMS from the model repository is empty or malformed.");
    }
    await fs.writeFile(path.join(this.modelsDir, "SHA256SUMS"), sumsText, "utf8");

    // 2. Download and verify each required (and optionally the cloning) file.
    const wanted = NEUTTS_MODEL_FILES.filter(
      (spec) => spec.required || (options?.includeCloning && spec.purpose === "encoder"),
    );
    for (const spec of wanted) {
      const expected = sums.get(spec.file);
      if (!expected) {
        throw new Error(
          `SHA256SUMS does not list ${spec.file}; refusing to install an unverified model file.`,
        );
      }
      await this.downloadViaSecretFetch({
        file: spec.file,
        url: resolveNeuTtsModelUrl(baseUrl, spec.file),
        expectedSha256: expected,
        expectedBytes: spec.bytes,
        endpointBase,
        boundEndpoint,
        getHfToken: options?.getHfToken,
        onProgress,
      });
    }

    // 3. Best-effort stock voice encodings (public GitHub raw; not secret).
    for (const voice of NEUTTS_STOCK_VOICES) {
      if (await this.voiceFilePath(voice.file)) continue;
      try {
        const res = await fetcher(resolveNeuTtsStockVoiceUrl(stockVoiceBaseUrl, voice.file), {
          method: "GET",
        });
        if (!res.ok) continue;
        const bytes = new Uint8Array(await res.arrayBuffer());
        if (bytes.byteLength === 0) continue;
        const dest = path.join(this.modelsDir, voice.file);
        const part = `${dest}.${process.pid}.${Date.now()}.part`;
        await fs.writeFile(part, bytes);
        await fs.rename(part, dest);
        onProgress?.({
          packId: NEUTTS_PROGRESS_ID,
          file: voice.file,
          phase: "done",
          receivedBytes: bytes.byteLength,
          totalBytes: bytes.byteLength,
          percent: 100,
        });
      } catch {
        // Stock voices are retried next install; the models are already usable
        // for any voice that did arrive.
      }
    }

    return this.getStatus();
  }

  async removeModels(): Promise<void> {
    await fs.rm(this.modelsDir, { recursive: true, force: true });
  }
}
