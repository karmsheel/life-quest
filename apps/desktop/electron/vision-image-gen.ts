/**
 * Define → Vision board: AI image generation on the companion's endpoint.
 *
 * A generated picture is a Library asset. The request goes to the operator's
 * OpenAI-compatible endpoint (`POST <base>/images/generations`) through
 * `secretFetch` with the OS-stored key bound to that endpoint
 * (`LAWS/SECRETS.md`); the image bytes are sniffed as a real picture before
 * anything is written, and only then saved under `assets/` tagged to the active
 * area.
 *
 * The key never enters the vault, an image download URL never carries it, and
 * a locked, archived or unknown area refuses BEFORE any outbound call.
 *
 * Electron-free at import time: `harness/pi-settings.ts` (which imports
 * Electron's `app` / `safeStorage`) is loaded lazily only when no
 * `endpointOverride` is supplied, so the security rules and the full flow can
 * be driven in plain Node against a loopback digital twin.
 */
import type { Asset, Result } from "@lifequest/vault-core";
import {
  ASSET_CAPTION_MAX,
  ASSET_MAX_BYTES,
  BASE_AREA_SLUG,
  IMAGE_MIME_EXT,
  openLiveDomain,
  saveAsset,
  sniffImageMime,
} from "@lifequest/vault-core";
import { secretFetch } from "./secret-transport.ts";

export type VisionImageSize = "1024x1024" | "1536x1024" | "1024x1536";

export const VISION_IMAGE_SIZES: readonly VisionImageSize[] = [
  "1024x1024",
  "1536x1024",
  "1024x1536",
] as const;

export const DEFAULT_VISION_IMAGE_MODEL = "gpt-image-1";
export const VISION_PROMPT_MAX = 2000;

const DEFAULT_VISION_IMAGE_SIZE: VisionImageSize = "1024x1024";
const VISION_MODEL_MAX = 128;
const GENERATION_TIMEOUT_MS = 120_000;
const IMAGE_DOWNLOAD_TIMEOUT_MS = 60_000;
const GENERATED_TAGS = ["vision", "ai-generated"] as const;

export type GenerateVisionImageInput = {
  prompt: string;
  size?: VisionImageSize;
  model?: string;
  domainSlug?: string | null;
  /** Optional override for E2E digital-twin testing against a loopback server. */
  endpointOverride?: {
    baseUrl: string;
    apiKey?: string | null;
    boundEndpoint?: string | null;
  };
  fetchImpl?: typeof fetch;
};

export type GeneratedVisionImage = {
  asset: Asset;
  revisedPrompt: string | null;
};

/** What the `vision:generateImage` IPC door accepts from the renderer. */
export type VisionGenerateImageRequest = {
  prompt: string;
  size?: VisionImageSize;
  model?: string;
  domainSlug?: string | null;
};

/**
 * Keep only the four fields a renderer may name.
 *
 * `endpointOverride` and `fetchImpl` are E2E seams on `GenerateVisionImageInput`,
 * and the IPC handler receives whatever object the renderer sent. Forwarding
 * that payload would let renderer script point the generation POST (and the
 * returned-URL download) at any host the renderer names. Picking the declared
 * fields here keeps the seams off the door; `prepareVisionImage` still validates
 * each value's type.
 */
export function visionGenerateRequest(raw: unknown): VisionGenerateImageRequest {
  const input = (
    raw && typeof raw === "object" ? raw : {}
  ) as Record<string, unknown>;
  return {
    prompt: input.prompt as string,
    ...(input.size !== undefined ? { size: input.size as VisionImageSize } : {}),
    ...(input.model !== undefined ? { model: input.model as string } : {}),
    ...(input.domainSlug !== undefined
      ? { domainSlug: input.domainSlug as string | null }
      : {}),
  };
}

/**
 * The fetched, sniffed picture waiting to be saved. Split out so the vault
 * service can keep the network call outside its write lane and take the lane
 * only for the `saveAsset` step.
 */
export type PreparedVisionImage = {
  bytes: Uint8Array;
  mime: string;
  name: string;
  caption: string;
  areaSlugs: string[];
  revisedPrompt: string | null;
};

type EndpointConfig = {
  baseUrl: string;
  boundEndpoint: string | null;
  resolveSecret: () => Promise<string | null> | string | null;
};

function messageOf(error: unknown, fallback: string): string {
  if (error instanceof Error) {
    if (error.name === "AbortError" || error.name === "TimeoutError") {
      return "Image generation timed out.";
    }
    return error.message || fallback;
  }
  return fallback;
}

function slugifyPrompt(prompt: string): string {
  return prompt
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
}

/**
 * Which live area the generated picture is filed under.
 *
 * A missing/null/empty/`life` slug means the vault-level Library (no area).
 * Anything else must be a live area — a locked, archived or malformed slug
 * fails closed before the outbound call or any byte is written.
 */
async function resolveLiveArea(
  rootPath: string,
  domainSlug: string | null | undefined,
): Promise<Result<string | null>> {
  if (domainSlug === undefined || domainSlug === null) {
    return { ok: true, value: null };
  }
  if (typeof domainSlug !== "string") {
    return { ok: false, error: "domainSlug must be text." };
  }
  const slug = domainSlug.trim();
  if (!slug || slug === BASE_AREA_SLUG) return { ok: true, value: null };
  const area = await openLiveDomain(rootPath, slug);
  if (!area.ok) return { ok: false, error: area.error };
  return { ok: true, value: slug };
}

async function resolveEndpoint(
  input: GenerateVisionImageInput,
): Promise<Result<EndpointConfig>> {
  if (input.endpointOverride) {
    const baseUrl = input.endpointOverride.baseUrl.trim();
    if (!baseUrl) {
      return { ok: false, error: "The image generation endpoint is empty." };
    }
    const apiKey = input.endpointOverride.apiKey ?? null;
    return {
      ok: true,
      value: {
        baseUrl,
        boundEndpoint: input.endpointOverride.boundEndpoint ?? baseUrl,
        resolveSecret: () => apiKey,
      },
    };
  }
  // Lazy on purpose: this module is imported directly by the plain-Node E2E rig
  // with `endpointOverride`, and `pi-settings.ts` imports Electron.
  const { isLoopbackEndpoint, readPiEndpointStamp, readPiKey, readPiSettings } =
    await import("./harness/pi-settings.ts");
  const settings = await readPiSettings();
  const baseUrl = settings.baseUrl.trim();
  const boundEndpoint = await readPiEndpointStamp();
  return {
    ok: true,
    value: {
      baseUrl,
      boundEndpoint,
      resolveSecret: async () => {
        const key = await readPiKey();
        if (!key && !isLoopbackEndpoint(baseUrl)) {
          throw new Error(
            "Configure an API key in Companion settings to generate vision images.",
          );
        }
        return key;
      },
    },
  };
}

/**
 * Download an image URL returned instead of `b64_json`.
 *
 * `binding: null` on purpose: the API key is never sent to an image URL, while
 * `secretFetch` still refuses remote plain http and every redirect.
 */
async function downloadGeneratedImage(
  url: string,
  fetchImpl: typeof fetch | undefined,
): Promise<Result<Uint8Array>> {
  const res = await secretFetch({
    url,
    binding: null,
    allowSameOriginRedirects: false,
    timeoutMs: IMAGE_DOWNLOAD_TIMEOUT_MS,
    fetchImpl,
  });
  if (!res.ok) {
    return { ok: false, error: `Image download failed (${res.status}).` };
  }
  const declared = Number(res.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > ASSET_MAX_BYTES) {
    return {
      ok: false,
      error: `Generated image is larger than ${Math.round(ASSET_MAX_BYTES / (1024 * 1024))} MB.`,
    };
  }
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.byteLength > ASSET_MAX_BYTES) {
    return {
      ok: false,
      error: `Generated image is larger than ${Math.round(ASSET_MAX_BYTES / (1024 * 1024))} MB.`,
    };
  }
  return { ok: true, value: bytes };
}

/**
 * Validate the request, ask the configured endpoint for one image, and return
 * its sniffed bytes. Writes nothing: the caller saves the prepared picture.
 */
export async function prepareVisionImage(
  rootPath: string,
  input: GenerateVisionImageInput,
): Promise<Result<PreparedVisionImage>> {
  // ── validate everything before any outbound call or write ────────────────
  if (typeof input?.prompt !== "string") {
    return { ok: false, error: "Describe the image you want to generate." };
  }
  const prompt = input.prompt.trim();
  if (!prompt) {
    return { ok: false, error: "Describe the image you want to generate." };
  }
  if (prompt.length > VISION_PROMPT_MAX) {
    return {
      ok: false,
      error: `A vision prompt is at most ${VISION_PROMPT_MAX} characters.`,
    };
  }

  let size: VisionImageSize = DEFAULT_VISION_IMAGE_SIZE;
  if (input.size !== undefined) {
    if (!VISION_IMAGE_SIZES.includes(input.size)) {
      return { ok: false, error: `Unsupported image size: ${String(input.size)}.` };
    }
    size = input.size;
  }

  let model = DEFAULT_VISION_IMAGE_MODEL;
  if (input.model !== undefined) {
    if (typeof input.model !== "string") {
      return { ok: false, error: "Image model must be text." };
    }
    const trimmedModel = input.model.trim();
    if (!trimmedModel || trimmedModel.length > VISION_MODEL_MAX) {
      return {
        ok: false,
        error: `Image model must be between 1 and ${VISION_MODEL_MAX} characters.`,
      };
    }
    model = trimmedModel;
  }

  // A locked, archived or unknown area fails closed before spending a call.
  const area = await resolveLiveArea(rootPath, input.domainSlug);
  if (!area.ok) return area;
  const liveAreaSlug = area.value;

  try {
    const endpoint = await resolveEndpoint(input);
    if (!endpoint.ok) return endpoint;
    const { baseUrl, boundEndpoint, resolveSecret } = endpoint.value;
    const cleanBase = baseUrl.replace(/\/+$/, "");
    if (!cleanBase) {
      return { ok: false, error: "The image generation endpoint is empty." };
    }

    const res = await secretFetch({
      url: `${cleanBase}/images/generations`,
      endpointBase: cleanBase,
      binding: { boundEndpoint, resolveSecret },
      init: {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
        },
        body: JSON.stringify({
          model,
          prompt,
          n: 1,
          size,
          response_format: "b64_json",
        }),
      },
      timeoutMs: GENERATION_TIMEOUT_MS,
      fetchImpl: input.fetchImpl,
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      return {
        ok: false,
        error: `Image generation API failed (${res.status})${detail ? `: ${detail.slice(0, 160)}` : ""}`,
      };
    }

    let parsed: unknown;
    try {
      parsed = await res.json();
    } catch {
      return { ok: false, error: "Image generation returned an unreadable response." };
    }
    const payload =
      parsed && typeof parsed === "object"
        ? (parsed as { data?: unknown })
        : null;
    const first =
      Array.isArray(payload?.data) && payload.data.length > 0
        ? payload.data[0]
        : null;
    if (!first || typeof first !== "object") {
      return { ok: false, error: "Image generation returned no image." };
    }
    const record = first as {
      b64_json?: unknown;
      url?: unknown;
      revised_prompt?: unknown;
    };
    const revisedPrompt =
      typeof record.revised_prompt === "string" && record.revised_prompt.trim()
        ? record.revised_prompt.trim()
        : null;

    let bytes: Uint8Array;
    if (typeof record.b64_json === "string" && record.b64_json.trim()) {
      bytes = new Uint8Array(Buffer.from(record.b64_json, "base64"));
    } else if (typeof record.url === "string" && record.url.trim()) {
      const downloaded = await downloadGeneratedImage(
        record.url.trim(),
        input.fetchImpl,
      );
      if (!downloaded.ok) return downloaded;
      bytes = downloaded.value;
    } else {
      return { ok: false, error: "Image generation returned no image." };
    }

    if (bytes.byteLength === 0) {
      return { ok: false, error: "Image generation returned an empty image." };
    }
    if (bytes.byteLength > ASSET_MAX_BYTES) {
      return {
        ok: false,
        error: `Generated image is larger than ${Math.round(ASSET_MAX_BYTES / (1024 * 1024))} MB.`,
      };
    }
    // The bytes decide: an HTML/SVG/corrupt payload is refused BEFORE a save.
    const mime = sniffImageMime(bytes);
    if (!mime) {
      return {
        ok: false,
        error: "Image generation did not return a PNG, JPEG, GIF or WebP picture.",
      };
    }

    const slug = slugifyPrompt(prompt);
    return {
      ok: true,
      value: {
        bytes,
        mime,
        name: `vision-${slug || "image"}.${IMAGE_MIME_EXT[mime]}`,
        caption: (revisedPrompt ?? prompt).slice(0, ASSET_CAPTION_MAX),
        areaSlugs: liveAreaSlug ? [liveAreaSlug] : [],
        revisedPrompt,
      },
    };
  } catch (error) {
    return { ok: false, error: messageOf(error, "Image generation failed.") };
  }
}

/** Save a prepared picture into the Library; it is the only vault write. */
export async function commitVisionImage(
  rootPath: string,
  prepared: PreparedVisionImage,
): Promise<Result<GeneratedVisionImage>> {
  try {
    const saved = await saveAsset(rootPath, {
      bytes: prepared.bytes,
      mime: prepared.mime,
      name: prepared.name,
      caption: prepared.caption,
      areaSlugs: prepared.areaSlugs,
      tags: [...GENERATED_TAGS],
      source: { kind: "upload" },
    });
    if (!saved.ok) return saved;
    return {
      ok: true,
      value: { asset: saved.value, revisedPrompt: prepared.revisedPrompt },
    };
  } catch (error) {
    return {
      ok: false,
      error: messageOf(error, "The generated image could not be saved to the Library."),
    };
  }
}

/**
 * Generate one image on the companion's endpoint and file it in the Library.
 *
 * Every thrown error (`SecretTransportError`, a timeout, a network failure, a
 * malformed response) becomes `{ ok: false, error }` — nothing crosses IPC as
 * an exception.
 */
export async function generateVisionImage(
  rootPath: string,
  input: GenerateVisionImageInput,
): Promise<Result<GeneratedVisionImage>> {
  const prepared = await prepareVisionImage(rootPath, input);
  if (!prepared.ok) return prepared;
  return commitVisionImage(rootPath, prepared.value);
}
