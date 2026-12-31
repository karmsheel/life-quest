/**
 * On-disk TinyASR model store & downloader (`userData/voice-models/tinyasr/`).
 *
 * Downloads `.gz` artifacts from the public `TelegramMessenger/TinyASR` mirror
 * (or the E2E loopback twin), decompresses into `.part` temp files, computes
 * SHA-256 digests, and atomically moves completed files into place.
 */
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { gunzip } from "node:zlib";
import { promisify } from "node:util";
import {
  TINYASR_DEFAULT_BASE_URL,
  TINYASR_PACKS,
  TINYASR_PARA_FILE,
  TINYASR_VAD_FILE,
  findTinyAsrPack,
  resolveTinyAsrDownloadUrl,
  type TinyAsrPackSpec,
} from "./tinyasr-catalog.ts";

const gunzipAsync = promisify(gunzip);

export type InstalledFileMeta = {
  file: string;
  bytes: number;
  sha256: string;
  installedAt: string;
};

export type TinyAsrManifest = {
  schemaVersion: 1;
  files: Record<string, InstalledFileMeta>;
};

export type VoiceDownloadProgress = {
  packId: string;
  file: string;
  phase: "downloading" | "extracting" | "verifying" | "done" | "error";
  receivedBytes: number;
  totalBytes: number;
  percent: number;
  error?: string;
};

export type InstalledPackPaths = {
  packId: string;
  asrPath: string;
  vadPath: string;
  paraPath: string | null;
};

export type TinyAsrPackView = {
  id: string;
  name: string;
  file: string;
  languages: readonly { code: string; label: string }[];
  gzBytes: number;
  recommended: boolean;
  installed: boolean;
  installedBytes: number | null;
  installedAt: string | null;
};

function sha256Hex(bytes: Uint8Array): string {
  return crypto.createHash("sha256").update(bytes).digest("hex");
}

function isGzipBuffer(bytes: Uint8Array): boolean {
  return bytes.byteLength >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
}

export class VoiceModelManager {
  private readonly modelsDir: string;
  private readonly manifestPath: string;
  private readonly activeDownloads = new Map<string, AbortController>();

  constructor(userDataDir: string) {
    this.modelsDir = path.join(userDataDir, "voice-models", "tinyasr");
    this.manifestPath = path.join(this.modelsDir, "manifest.json");
  }

  getModelsDir(): string {
    return this.modelsDir;
  }

  private async readManifest(): Promise<TinyAsrManifest> {
    try {
      const raw = await fs.readFile(this.manifestPath, "utf8");
      const parsed = JSON.parse(raw) as Partial<TinyAsrManifest>;
      if (parsed && parsed.files && typeof parsed.files === "object") {
        return { schemaVersion: 1, files: parsed.files };
      }
    } catch {
      // Missing or corrupt manifest resets cleanly; files on disk are re-checked.
    }
    return { schemaVersion: 1, files: {} };
  }

  private async writeManifest(manifest: TinyAsrManifest): Promise<void> {
    await fs.mkdir(this.modelsDir, { recursive: true });
    const tmp = `${this.manifestPath}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(tmp, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
    await fs.rename(tmp, this.manifestPath);
  }

  private async fileSizeIfExists(fileName: string): Promise<number | null> {
    try {
      const stat = await fs.stat(path.join(this.modelsDir, fileName));
      return stat.isFile() && stat.size > 0 ? stat.size : null;
    } catch {
      return null;
    }
  }

  async hasVad(): Promise<boolean> {
    return (await this.fileSizeIfExists(TINYASR_VAD_FILE.file)) !== null;
  }

  async listPacks(): Promise<TinyAsrPackView[]> {
    const manifest = await this.readManifest();
    const vadReady = await this.hasVad();
    const views: TinyAsrPackView[] = [];
    for (const pack of TINYASR_PACKS) {
      const size = await this.fileSizeIfExists(pack.file);
      const meta = manifest.files[pack.file];
      const installed = vadReady && size !== null;
      views.push({
        id: pack.id,
        name: pack.name,
        file: pack.file,
        languages: pack.languages,
        gzBytes: pack.gzBytes,
        recommended: Boolean(pack.recommended),
        installed,
        installedBytes: installed ? size : null,
        installedAt: installed ? (meta?.installedAt ?? null) : null,
      });
    }
    return views;
  }

  async resolveInstalledPack(packId: string): Promise<InstalledPackPaths | null> {
    const pack = findTinyAsrPack(packId);
    if (!pack) return null;
    const asrSize = await this.fileSizeIfExists(pack.file);
    const vadSize = await this.fileSizeIfExists(TINYASR_VAD_FILE.file);
    if (asrSize === null || vadSize === null) return null;
    const paraSize = await this.fileSizeIfExists(TINYASR_PARA_FILE.file);
    return {
      packId: pack.id,
      asrPath: path.join(this.modelsDir, pack.file),
      vadPath: path.join(this.modelsDir, TINYASR_VAD_FILE.file),
      paraPath:
        paraSize !== null
          ? path.join(this.modelsDir, TINYASR_PARA_FILE.file)
          : null,
    };
  }

  private async downloadAndInstallFile(options: {
    packId: string;
    file: string;
    gzFile: string;
    expectedGzBytes: number;
    baseUrl: string;
    signal: AbortSignal;
    onProgress?: (progress: VoiceDownloadProgress) => void;
    fetchImpl?: typeof fetch;
  }): Promise<InstalledFileMeta> {
    await fs.mkdir(this.modelsDir, { recursive: true });
    const url = resolveTinyAsrDownloadUrl(options.baseUrl, options.gzFile);
    const fetcher = options.fetchImpl ?? fetch;

    options.onProgress?.({
      packId: options.packId,
      file: options.file,
      phase: "downloading",
      receivedBytes: 0,
      totalBytes: options.expectedGzBytes,
      percent: 0,
    });

    const response = await fetcher(url, {
      method: "GET",
      signal: options.signal,
    });
    if (!response.ok) {
      throw new Error(
        `Failed to download ${options.gzFile} (HTTP ${response.status}).`,
      );
    }

    const headerLen = Number(response.headers.get("content-length") ?? "0");
    const totalBytes =
      Number.isFinite(headerLen) && headerLen > 0
        ? headerLen
        : options.expectedGzBytes;

    const chunks: Uint8Array[] = [];
    let receivedBytes = 0;

    if (response.body) {
      const reader = response.body.getReader();
      let lastReport = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;
        chunks.push(value);
        receivedBytes += value.byteLength;
        const now = Date.now();
        if (now - lastReport >= 120 || receivedBytes >= totalBytes) {
          lastReport = now;
          options.onProgress?.({
            packId: options.packId,
            file: options.file,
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
      chunks.push(buf);
      receivedBytes = buf.byteLength;
    }

    const compressed = new Uint8Array(receivedBytes);
    let offset = 0;
    for (const chunk of chunks) {
      compressed.set(chunk, offset);
      offset += chunk.byteLength;
    }

    options.onProgress?.({
      packId: options.packId,
      file: options.file,
      phase: "extracting",
      receivedBytes,
      totalBytes,
      percent: 96,
    });

    const uncompressed = isGzipBuffer(compressed)
      ? new Uint8Array(await gunzipAsync(compressed))
      : compressed;

    options.onProgress?.({
      packId: options.packId,
      file: options.file,
      phase: "verifying",
      receivedBytes,
      totalBytes,
      percent: 98,
    });

    const sha256 = sha256Hex(uncompressed);
    const destPath = path.join(this.modelsDir, options.file);
    const partPath = `${destPath}.${process.pid}.${Date.now()}.part`;
    await fs.writeFile(partPath, uncompressed);
    await fs.rename(partPath, destPath);

    return {
      file: options.file,
      bytes: uncompressed.byteLength,
      sha256,
      installedAt: new Date().toISOString(),
    };
  }

  async installPack(
    packId: string,
    options?: {
      baseUrl?: string;
      onProgress?: (progress: VoiceDownloadProgress) => void;
      fetchImpl?: typeof fetch;
    },
  ): Promise<InstalledPackPaths> {
    const pack: TinyAsrPackSpec | null = findTinyAsrPack(packId);
    if (!pack) {
      throw new Error(`Unknown TinyASR language pack "${packId}".`);
    }
    if (this.activeDownloads.has(packId)) {
      throw new Error(`Pack "${pack.name}" is already downloading.`);
    }

    const controller = new AbortController();
    this.activeDownloads.set(packId, controller);
    const baseUrl = options?.baseUrl ?? TINYASR_DEFAULT_BASE_URL;

    try {
      const manifest = await this.readManifest();

      // Ensure Silero VAD is installed first (shared across all packs).
      if (!(await this.hasVad())) {
        const vadMeta = await this.downloadAndInstallFile({
          packId,
          file: TINYASR_VAD_FILE.file,
          gzFile: TINYASR_VAD_FILE.gzFile,
          expectedGzBytes: TINYASR_VAD_FILE.gzBytes,
          baseUrl,
          signal: controller.signal,
          onProgress: options?.onProgress,
          fetchImpl: options?.fetchImpl,
        });
        manifest.files[TINYASR_VAD_FILE.file] = vadMeta;
      }

      // Download optional paragraph formatter (tinypar.tpar); ignore if absent on custom twins.
      if ((await this.fileSizeIfExists(TINYASR_PARA_FILE.file)) === null) {
        try {
          const paraMeta = await this.downloadAndInstallFile({
            packId,
            file: TINYASR_PARA_FILE.file,
            gzFile: TINYASR_PARA_FILE.gzFile,
            expectedGzBytes: TINYASR_PARA_FILE.gzBytes,
            baseUrl,
            signal: controller.signal,
            fetchImpl: options?.fetchImpl,
          });
          manifest.files[TINYASR_PARA_FILE.file] = paraMeta;
        } catch {
          // Paragraphing is optional; continue if not present.
        }
      }

      // Download the requested language pack.
      const packMeta = await this.downloadAndInstallFile({
        packId,
        file: pack.file,
        gzFile: pack.gzFile,
        expectedGzBytes: pack.gzBytes,
        baseUrl,
        signal: controller.signal,
        onProgress: options?.onProgress,
        fetchImpl: options?.fetchImpl,
      });
      manifest.files[pack.file] = packMeta;
      await this.writeManifest(manifest);

      options?.onProgress?.({
        packId,
        file: pack.file,
        phase: "done",
        receivedBytes: pack.gzBytes,
        totalBytes: pack.gzBytes,
        percent: 100,
      });

      const resolved = await this.resolveInstalledPack(packId);
      if (!resolved) {
        throw new Error(`Installed pack "${packId}" could not be verified on disk.`);
      }
      return resolved;
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Download failed.";
      options?.onProgress?.({
        packId,
        file: pack.file,
        phase: "error",
        receivedBytes: 0,
        totalBytes: pack.gzBytes,
        percent: 0,
        error: message,
      });
      throw error;
    } finally {
      this.activeDownloads.delete(packId);
    }
  }

  cancelDownload(packId: string): boolean {
    const controller = this.activeDownloads.get(packId);
    if (!controller) return false;
    controller.abort();
    return true;
  }

  async removePack(packId: string): Promise<void> {
    const pack = findTinyAsrPack(packId);
    if (!pack) {
      throw new Error(`Unknown TinyASR language pack "${packId}".`);
    }
    this.cancelDownload(packId);
    await fs.rm(path.join(this.modelsDir, pack.file), { force: true });
    const manifest = await this.readManifest();
    delete manifest.files[pack.file];
    await this.writeManifest(manifest);
  }
}
