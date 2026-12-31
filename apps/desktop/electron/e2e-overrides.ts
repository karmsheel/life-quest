/**
 * Compiled-out E2E override registry (beside `adapter-endpoints.ts`).
 *
 * Production input types (`GenerateVisionImageInput`, `TranscribeAudioInput`)
 * and production modules (`vision-image-gen.ts`, `phone-transcription.ts`,
 * `updater.ts`) MUST NOT carry test-hook fields like `endpointOverride` or
 * `fetchImpl`: any optional seam field on a production input type can ride an
 * IPC payload into main if a handler ever forgets to strip it.
 *
 * Instead, every E2E test override lives in this one module, behind the
 * build-time `__LIFEQUEST_E2E_SEAM__` flag:
 *   - In `scripts/bundle-electron.mjs` (shipped builds), `__LIFEQUEST_E2E_SEAM__`
 *     is defined `false` with `minifySyntax: true`. Every setter compiles to a
 *     no-op, every getter folds to `null`, and callers' override branches are
 *     dead-code-eliminated from `dist-electron/`.
 *   - In `scripts/dev.mjs` (dev / Electron E2E rigs), `__LIFEQUEST_E2E_SEAM__`
 *     is defined `true`.
 *   - In plain Node test runs (`node --test` importing `.ts` directly), the
 *     global is `undefined`, so the seam stays usable for digital-twin tests.
 */

declare const __LIFEQUEST_E2E_SEAM__: boolean | undefined;

const E2E_SEAM_COMPILED_IN =
  typeof __LIFEQUEST_E2E_SEAM__ === "boolean" ? __LIFEQUEST_E2E_SEAM__ : true;

export function isE2eSeamCompiledIn(): boolean {
  return E2E_SEAM_COMPILED_IN;
}

// ── Vision image generation ─────────────────────────────────────────────────

export type VisionImageE2eOverride = {
  endpoint?: {
    baseUrl: string;
    apiKey?: string | null;
    boundEndpoint?: string | null;
  };
  fetchImpl?: typeof fetch;
};

let visionImageOverride: VisionImageE2eOverride | null = null;

export function setVisionImageE2eOverride(
  override: VisionImageE2eOverride | null,
): void {
  if (!E2E_SEAM_COMPILED_IN) return;
  visionImageOverride = override;
}

export function getVisionImageE2eOverride(): VisionImageE2eOverride | null {
  return E2E_SEAM_COMPILED_IN ? visionImageOverride : null;
}

// ── Phone audio transcription ───────────────────────────────────────────────

export type PhoneTranscriptionE2eOverride = {
  baseUrl: string;
  apiKey?: string | null;
  boundEndpoint?: string | null;
};

let phoneTranscriptionOverride: PhoneTranscriptionE2eOverride | null = null;

export function setPhoneTranscriptionE2eOverride(
  override: PhoneTranscriptionE2eOverride | null,
): void {
  if (!E2E_SEAM_COMPILED_IN) return;
  phoneTranscriptionOverride = override;
}

export function getPhoneTranscriptionE2eOverride(): PhoneTranscriptionE2eOverride | null {
  return E2E_SEAM_COMPILED_IN ? phoneTranscriptionOverride : null;
}

// ── Local voice models (TinyASR / NeuTTS) ───────────────────────────────────

export type VoiceE2eOverride = {
  modelBaseUrl?: string;
  wasmDir?: string;
  /** Loopback NeuTTS model base (SHA256SUMS + GGUF files). */
  ttsModelBaseUrl?: string;
  /** Deterministic Hugging Face token for the loopback twin. */
  ttsHfToken?: string | null;
  /** Out-of-process worker twin command (`node fixture.mjs`). */
  ttsWorkerCommand?: { exe: string; args?: string[] };
};

let voiceOverride: VoiceE2eOverride | null = null;

export function setVoiceE2eOverride(override: VoiceE2eOverride | null): void {
  if (!E2E_SEAM_COMPILED_IN) return;
  voiceOverride = override;
}

export function getVoiceE2eOverride(): VoiceE2eOverride | null {
  return E2E_SEAM_COMPILED_IN ? voiceOverride : null;
}

// ── Auto-updater ────────────────────────────────────────────────────────────

export type UpdaterLauncherE2eOverride = {
  exe: string;
  args?: string[];
};

export type UpdaterTrustE2eOverride = {
  hosts: string[];
  allowHttp: boolean;
  strictAssetPath: boolean;
};

export type ExtensionRegistryE2eOverride = {
  officialUrl?: string;
  allowHttp?: boolean;
};

export type CloudroomCliE2eOverride = {
  exe: string;
  args?: string[];
};

let updaterFeedUrlOverride: string | null = null;
let updaterLauncherOverride: UpdaterLauncherE2eOverride | null = null;
let updaterTrustOverride: UpdaterTrustE2eOverride | null = null;
let extensionRegistryOverride: ExtensionRegistryE2eOverride | null = null;
let cloudroomCliOverride: CloudroomCliE2eOverride | null = null;

export function setUpdaterFeedUrlOverride(url: string | null): void {
  if (!E2E_SEAM_COMPILED_IN) return;
  updaterFeedUrlOverride =
    url === null ? null : url.endsWith("/") ? url : `${url}/`;
}

export function getUpdaterFeedUrlOverride(): string | null {
  return E2E_SEAM_COMPILED_IN ? updaterFeedUrlOverride : null;
}

export function setUpdaterLauncherOverride(
  launcher: UpdaterLauncherE2eOverride | null,
): void {
  if (!E2E_SEAM_COMPILED_IN) return;
  updaterLauncherOverride = launcher;
}

export function getUpdaterLauncherOverride(): UpdaterLauncherE2eOverride | null {
  return E2E_SEAM_COMPILED_IN ? updaterLauncherOverride : null;
}

export function setUpdaterTrustOverride(
  policy:
    | (Omit<UpdaterTrustE2eOverride, "strictAssetPath"> & {
        strictAssetPath?: boolean;
      })
    | null,
): void {
  if (!E2E_SEAM_COMPILED_IN) return;
  updaterTrustOverride = policy
    ? {
        hosts: policy.hosts,
        allowHttp: policy.allowHttp,
        strictAssetPath: policy.strictAssetPath ?? false,
      }
    : null;
}

export function getUpdaterTrustOverride(): UpdaterTrustE2eOverride | null {
  return E2E_SEAM_COMPILED_IN ? updaterTrustOverride : null;
}

export function setExtensionRegistryE2eOverride(
  override: ExtensionRegistryE2eOverride | null,
): void {
  if (!E2E_SEAM_COMPILED_IN) return;
  extensionRegistryOverride = override;
}

export function getExtensionRegistryE2eOverride(): ExtensionRegistryE2eOverride | null {
  return E2E_SEAM_COMPILED_IN ? extensionRegistryOverride : null;
}

export function setCloudroomCliE2eOverride(
  override: CloudroomCliE2eOverride | null,
): void {
  if (!E2E_SEAM_COMPILED_IN) return;
  cloudroomCliOverride = override;
}

export function getCloudroomCliE2eOverride(): CloudroomCliE2eOverride | null {
  return E2E_SEAM_COMPILED_IN ? cloudroomCliOverride : null;
}

/** Clear every registered E2E override (between test phases). */
export function resetAllE2eOverrides(): void {
  if (!E2E_SEAM_COMPILED_IN) return;
  visionImageOverride = null;
  phoneTranscriptionOverride = null;
  voiceOverride = null;
  updaterFeedUrlOverride = null;
  updaterLauncherOverride = null;
  updaterTrustOverride = null;
  extensionRegistryOverride = null;
  cloudroomCliOverride = null;
}
