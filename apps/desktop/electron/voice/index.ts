/**
 * Singleton Electron-main lifecycle wrapper around `VoiceService`.
 *
 * Keeps `VoiceService` testable in plain Node (without importing `electron`)
 * while giving `main.ts` and `phone-transcription.ts` one shared instance bound
 * to `app.getPath("userData")`.
 */
import { app, BrowserWindow } from "electron";
import {
  clearHfToken,
  getHfToken,
  hasHfToken,
  setHfToken,
} from "../secrets.ts";
import {
  VoiceService,
  type VoiceEvent,
  type VoiceSecretStore,
} from "./voice-service.ts";

let singleton: VoiceService | null = null;

const secretStore: VoiceSecretStore = {
  hasHfToken,
  setHfToken,
  clearHfToken,
  getHfToken,
};

function broadcastVoiceEvent(event: VoiceEvent): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.webContents.send("voice:event", event);
    }
  }
}

export function getVoiceService(): VoiceService {
  if (!singleton) {
    singleton = new VoiceService({
      userDataDir: app.getPath("userData"),
      secrets: secretStore,
      onEvent: broadcastVoiceEvent,
    });
  }
  return singleton;
}

export async function shutdownVoiceService(): Promise<void> {
  if (!singleton) return;
  const active = singleton;
  singleton = null;
  await active.shutdown();
}

export type {
  NeuTtsTtsStatusView,
  VoiceEvent,
  VoiceSecretStore,
  VoiceStateView,
} from "./voice-service.ts";
export type {
  TinyAsrContextBias,
  TinyAsrSessionUpdate,
} from "./tinyasr-wasm.ts";
export type {
  TinyAsrPackView,
  VoiceDownloadProgress,
} from "./voice-model-manager.ts";
export type {
  NeuTtsCustomVoiceView,
  NeuTtsStockVoiceView,
} from "./neutts-model-manager.ts";
export type {
  PhoneTranscriptionMode,
  VoiceSettings,
  VoiceSettingsPatch,
} from "./voice-settings.ts";
