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
import {
  isLoopbackEndpoint,
  readPiEndpointStamp,
  readPiKey,
  readPiSettings,
} from "./harness/pi-settings.ts";
import { endpointRefusal, storedKeyRefusal } from "../shared/pi-endpoint.ts";

const DEFAULT_TRANSCRIPTION_MODEL = "whisper-1";
const TRANSCRIPTION_TIMEOUT_MS = 120_000;

export type TranscribeAudioInput = {
  bytes: Uint8Array;
  filename: string;
  mime: string;
  model?: string;
  /** Optional override for E2E digital twin testing against a loopback server. */
  endpointOverride?: { baseUrl: string; apiKey?: string | null };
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
  let apiKey: string | null;

  if (input.endpointOverride) {
    baseUrl = input.endpointOverride.baseUrl.trim();
    apiKey = input.endpointOverride.apiKey ?? null;
  } else {
    const settings = await readPiSettings();
    baseUrl = settings.baseUrl.trim();
    const urlRefusal = endpointRefusal(baseUrl);
    if (urlRefusal) {
      return { ok: false, error: urlRefusal };
    }
    const stamp = await readPiEndpointStamp();
    const keyRefusal = storedKeyRefusal(baseUrl, stamp);
    if (keyRefusal) {
      return { ok: false, error: keyRefusal };
    }
    apiKey = await readPiKey();
    if (!apiKey && !isLoopbackEndpoint(baseUrl)) {
      return {
        ok: false,
        error: "Configure an API key in Companion settings to transcribe voice notes.",
      };
    }
  }

  const endpoint = `${baseUrl.replace(/\/+$/, "")}/audio/transcriptions`;
  const form = new FormData();
  const copy = new Uint8Array(input.bytes.byteLength);
  copy.set(input.bytes);
  const blob = new Blob([copy], { type: input.mime || "audio/mp4" });
  form.append("file", blob, input.filename || "voice-note.m4a");
  form.append("model", input.model || DEFAULT_TRANSCRIPTION_MODEL);

  const headers: Record<string, string> = {};
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TRANSCRIPTION_TIMEOUT_MS);
  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers,
      body: form,
      signal: controller.signal,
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
        error instanceof Error && error.name === "AbortError"
          ? "Transcription timed out."
          : error instanceof Error
            ? error.message
            : "Transcription failed.",
    };
  } finally {
    clearTimeout(timer);
  }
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
  const transcribe = options.transcribe ?? transcribeAudioViaApi;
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
