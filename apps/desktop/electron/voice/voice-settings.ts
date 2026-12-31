/**
 * Machine-local voice preferences (`userData/voice-settings.json`).
 *
 * Stored in app `userData` — never inside the vault (`LAWS/VOICE.md`).
 * Phase 1 uses the TinyASR STT fields; Phase 2 fields are reserved with stable
 * defaults so settings survive the upgrade without migration.
 */
import path from "node:path";
import { createJsonStore } from "@lifequest/vault-core";

export type PhoneTranscriptionMode = "auto" | "local" | "api";

export type VoiceSettings = {
  schemaVersion: 1;
  sttPackId: string;
  sttLanguage: string;
  phoneTranscriptionMode: PhoneTranscriptionMode;
  idleUnloadMs: number;
  // Phase 2 (NeuTTS Mini 1) reserved fields
  ttsVoiceId: string;
  ttsLanguage: string;
  ttsAutoSpeak: boolean;
};

export type VoiceSettingsPatch = Partial<
  Pick<
    VoiceSettings,
    | "sttPackId"
    | "sttLanguage"
    | "phoneTranscriptionMode"
    | "idleUnloadMs"
    | "ttsVoiceId"
    | "ttsLanguage"
    | "ttsAutoSpeak"
  >
>;

export const DEFAULT_VOICE_SETTINGS: VoiceSettings = {
  schemaVersion: 1,
  sttPackId: "en-ru-uk",
  sttLanguage: "en",
  phoneTranscriptionMode: "auto",
  idleUnloadMs: 300_000,
  ttsVoiceId: "arthur",
  ttsLanguage: "en",
  ttsAutoSpeak: false,
};

function isPhoneMode(value: unknown): value is PhoneTranscriptionMode {
  return value === "auto" || value === "local" || value === "api";
}

export function normalizeVoiceSettings(raw: unknown): VoiceSettings {
  const input =
    raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const sttPackId =
    typeof input.sttPackId === "string" && input.sttPackId.trim()
      ? input.sttPackId.trim()
      : DEFAULT_VOICE_SETTINGS.sttPackId;
  const sttLanguage =
    typeof input.sttLanguage === "string" && input.sttLanguage.trim()
      ? input.sttLanguage.trim()
      : DEFAULT_VOICE_SETTINGS.sttLanguage;
  const phoneTranscriptionMode = isPhoneMode(input.phoneTranscriptionMode)
    ? input.phoneTranscriptionMode
    : DEFAULT_VOICE_SETTINGS.phoneTranscriptionMode;
  const idleUnloadMs =
    typeof input.idleUnloadMs === "number" &&
    Number.isFinite(input.idleUnloadMs) &&
    input.idleUnloadMs >= 10_000 &&
    input.idleUnloadMs <= 3_600_000
      ? Math.round(input.idleUnloadMs)
      : DEFAULT_VOICE_SETTINGS.idleUnloadMs;
  const ttsVoiceId =
    typeof input.ttsVoiceId === "string" && input.ttsVoiceId.trim()
      ? input.ttsVoiceId.trim()
      : DEFAULT_VOICE_SETTINGS.ttsVoiceId;
  const ttsLanguage =
    typeof input.ttsLanguage === "string" && input.ttsLanguage.trim()
      ? input.ttsLanguage.trim()
      : DEFAULT_VOICE_SETTINGS.ttsLanguage;
  const ttsAutoSpeak =
    typeof input.ttsAutoSpeak === "boolean"
      ? input.ttsAutoSpeak
      : DEFAULT_VOICE_SETTINGS.ttsAutoSpeak;

  return {
    schemaVersion: 1,
    sttPackId,
    sttLanguage,
    phoneTranscriptionMode,
    idleUnloadMs,
    ttsVoiceId,
    ttsLanguage,
    ttsAutoSpeak,
  };
}

export function createVoiceSettingsStore(userDataDir: string) {
  const filePath = path.join(userDataDir, "voice-settings.json");
  const store = createJsonStore<VoiceSettings>({
    path: filePath,
    fallback: () => ({ ...DEFAULT_VOICE_SETTINGS }),
    parse: normalizeVoiceSettings,
  });

  return {
    filePath,
    read: () => store.read(),
    update: (patch: VoiceSettingsPatch) =>
      store.transact((current) => {
        const next = normalizeVoiceSettings({
          ...current,
          ...patch,
        });
        return { next, result: next };
      }),
  };
}
