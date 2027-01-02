/**
 * Desktop-side audio transcription for Phone Door v2 (API-only first).
 *
 * Uses the operator's configured OpenAI-compatible endpoint and OS-stored key
 * from `pi-settings.ts` (respecting `LAWS/SECRETS.md` and endpoint-stamped key
 * refusal). Never sends an API key to a mismatched host and never deletes or
 * replaces the raw audio asset stored in Notebox.
 */
import type { Result } from "@lifequest/vault-core";
import { setPhoneTranscriptionState } from "@lifequest/vault-core";
import { getPhoneTranscriptionE2eOverride } from "./e2e-overrides.ts";
import { secretFetch } from "./secret-transport.ts";
import { isWavBytes } from "./voice/wav-decode.ts";
import type { VoiceService } from "./voice/voice-service.ts";

declare const __LIFEQUEST_E2E_SEAM__: boolean | undefined;

const DEFAULT_TRANSCRIPTION_MODEL = "whisper-1";
const TRANSCRIPTION_TIMEOUT_MS = 120_000;

export type TranscribeAudioInput = {
  bytes: Uint8Array;
  filename: string;
  mime: string;
  model?: string;
};

export type TranscribeAudioFn = (
  input: TranscribeAudioInput,
) => Promise<Result<{ text: string }>>;

/**
 * Call `<baseUrl>/audio/transcriptions` with multipart/form-data.
 *
 * Returns `{ ok: true, value: { text } }` on success or a clean error sentence
 * when no key is configured, the endpoint is refused, or the API fails.
 */
export async function transcribeAudioViaApi(
  input: TranscribeAudioInput,
): Promise<Result<{ text: string }>> {
  let baseUrl: string;
  let boundEndpoint: string | null;
  let resolveSecret: () => Promise<string | null> | string | null;

  const e2eOverride =
    typeof __LIFEQUEST_E2E_SEAM__ !== "boolean" || __LIFEQUEST_E2E_SEAM__
      ? getPhoneTranscriptionE2eOverride()
      : null;

  if (e2eOverride) {
    baseUrl = e2eOverride.baseUrl.trim();
    const overrideKey = e2eOverride.apiKey ?? null;
    boundEndpoint = e2eOverride.boundEndpoint ?? baseUrl;
    resolveSecret = () => overrideKey;
  } else {
    const { isLoopbackEndpoint, readPiEndpointStamp, readPiKey, readPiSettings } =
      await import("./harness/pi-settings.ts");
    const settings = await readPiSettings();
    baseUrl = settings.baseUrl.trim();
    boundEndpoint = await readPiEndpointStamp();
    resolveSecret = async () => {
      const key = await readPiKey();
      if (!key && !isLoopbackEndpoint(baseUrl)) {
        throw new Error(
          "Configure an API key in Companion settings to transcribe voice notes.",
        );
      }
      return key;
    };
  }

  const cleanBase = baseUrl.replace(/\/+$/, "");
  const endpoint = `${cleanBase}/audio/transcriptions`;
  const form = new FormData();
  const copy = new Uint8Array(input.bytes.byteLength);
  copy.set(input.bytes);
  const blob = new Blob([copy], { type: input.mime || "audio/mp4" });
  form.append("file", blob, input.filename || "voice-note.m4a");
  form.append("model", input.model || DEFAULT_TRANSCRIPTION_MODEL);

  try {
    const res = await secretFetch({
      url: endpoint,
      endpointBase: cleanBase,
      binding: { boundEndpoint, resolveSecret },
      init: { method: "POST", body: form },
      timeoutMs: TRANSCRIPTION_TIMEOUT_MS,
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      return {
        ok: false,
        error: `Transcription API failed (${res.status})${detail ? `: ${detail.slice(0, 160)}` : ""}`,
      };
    }
    const contentType = res.headers.get("content-type") ?? "";
    let text = "";
    if (contentType.includes("application/json")) {
      const parsed = (await res.json()) as { text?: unknown };
      text = typeof parsed?.text === "string" ? parsed.text.trim() : "";
    } else {
      text = (await res.text()).trim();
    }
    if (!text) {
      return { ok: false, error: "Transcription returned empty text." };
    }
    return { ok: true, value: { text } };
  } catch (error) {
    return {
      ok: false,
      error:
        error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError")
          ? "Transcription timed out."
          : error instanceof Error
            ? error.message
            : "Transcription failed.",
    };
  }
}

/**
 * Transcribe a WAV recording locally using the TinyASR `VoiceService`.
 */
export async function transcribeAudioLocal(
  input: TranscribeAudioInput,
  voiceService: VoiceService,
): Promise<Result<{ text: string }>> {
  if (!isWavBytes(input.bytes)) {
    return {
      ok: false,
      error:
        "Local transcription currently decodes WAV recordings directly; compressed formats fall back to the companion API.",
    };
  }
  const result = await voiceService.transcribeWavBytes(input.bytes);
  if (!result.ok) return result;
  const text = result.value.text.trim();
  if (!text) {
    return { ok: false, error: "Local transcription returned empty text." };
  }
  return { ok: true, value: { text } };
}

/**
 * Resolve the operator's preferred transcription backend (local TinyASR first
 * in `auto`/`local` mode, API fallback when configured or when an E2E API twin
 * override is active).
 */
export async function transcribeAudioPreferred(
  input: TranscribeAudioInput,
): Promise<Result<{ text: string }>> {
  const e2eOverride =
    typeof __LIFEQUEST_E2E_SEAM__ !== "boolean" || __LIFEQUEST_E2E_SEAM__
      ? getPhoneTranscriptionE2eOverride()
      : null;
  if (e2eOverride) {
    return transcribeAudioViaApi(input);
  }

  try {
    const { getVoiceService } = await import("./voice/index.ts");
    const voice = getVoiceService();
    const settings = await voice.getSettings();

    if (settings.phoneTranscriptionMode === "api") {
      return transcribeAudioViaApi(input);
    }

    const ready = await voice.isLocalSttReady();
    if (ready && isWavBytes(input.bytes)) {
      const local = await transcribeAudioLocal(input, voice);
      if (local.ok || settings.phoneTranscriptionMode === "local") {
        return local;
      }
    } else if (settings.phoneTranscriptionMode === "local") {
      return {
        ok: false,
        error: ready
          ? "Local transcription requires WAV audio in Local-only mode."
          : "No local speech model is installed. Open Settings → Voice to install TinyASR.",
      };
    }
  } catch {
    // Plain Node contexts without Electron app fall back cleanly to API.
  }

  return transcribeAudioViaApi(input);
}

/**
 * Run transcription in the background after an audio Notebox capture lands.
 *
 * Raw audio is already safely persisted before this runs; on success the
 * transcript is appended to the signal's body without replacing or deleting the
 * audio attachment.
 */
export function schedulePhoneAudioTranscription(options: {
  root: string;
  signalId: string;
  existingBody: string;
  bytes: Uint8Array;
  filename: string;
  mime: string;
  transcribe?: TranscribeAudioFn;
  updateSignalBody: (signalId: string, nextBody: string) => Promise<Result<unknown>>;
  onUpdated?: () => void;
}): Promise<void> {
  const transcribe = options.transcribe ?? transcribeAudioPreferred;
  return (async () => {
    await setPhoneTranscriptionState(options.root, options.signalId, "pending", null);
    const result = await transcribe({
      bytes: options.bytes,
      filename: options.filename,
      mime: options.mime,
    });
    if (!result.ok) {
      await setPhoneTranscriptionState(
        options.root,
        options.signalId,
        "failed",
        result.error,
      );
      options.onUpdated?.();
      return;
    }
    const existing = options.existingBody.trim();
    const transcript = result.value.text.trim();
    const nextBody = existing ? `${existing}\n\n${transcript}` : transcript;
    const updated = await options.updateSignalBody(options.signalId, nextBody);
    if (!updated.ok) {
      await setPhoneTranscriptionState(
        options.root,
        options.signalId,
        "failed",
        updated.error,
      );
      options.onUpdated?.();
      return;
    }
    await setPhoneTranscriptionState(options.root, options.signalId, "done", null);
    options.onUpdated?.();
  })().catch(async (error) => {
    await setPhoneTranscriptionState(
      options.root,
      options.signalId,
      "failed",
      error instanceof Error ? error.message : "Transcription failed",
    ).catch(() => undefined);
    options.onUpdated?.();
  });
}
