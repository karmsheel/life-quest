/**
 * Typed E2E harness for Settings → Voice (TinyASR + NeuTTS Mini 1), live
 * dictation, and chat read-aloud, driven by `voice-ui.electron.mjs`.
 */
import { StrictMode, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, Link } from "react-router-dom";
import { Mic, MicOff } from "lucide-react";
import { SettingsContent } from "@/components/settings/SettingsContent";
import { ThemeProvider } from "@/components/theme/ThemeProvider";
import { VaultProvider } from "@/state/VaultProvider";
import { useChatDictation } from "@/components/hermes/useChatDictation";
import { useChatTts } from "@/components/hermes/useChatTts";
import { TurnTimeline } from "@/components/hermes/turn/TurnTimeline";
import { FULL_CAPABILITIES, type TurnRecord } from "@/lib/turn-timeline";
import type { SettingsViewId } from "@/lib/settings-views";
import type {
  NeuTtsCustomVoiceView,
  VoiceEvent,
  VoicePackView,
  VoiceStateView,
} from "@/vite-env";
import {
  NEUTTS_LANGUAGES,
  NEUTTS_STOCK_VOICES,
} from "../electron/voice/neutts-catalog.ts";
import { installMockBridge, mockVaultSnapshot, ok, fail } from "./mock-bridge";
import "@/styles/global.css";
import "@/components/hermes/ChatDictation.css";
import "@/components/settings/SettingsVoice.css";

const INITIAL_PACKS: VoicePackView[] = [
  {
    id: "en-ru-uk",
    name: "English, Russian, Ukrainian",
    file: "en-ru-uk.tzf",
    languages: [
      { code: "en", label: "English" },
      { code: "ru", label: "Russian" },
      { code: "uk", label: "Ukrainian" },
    ],
    gzBytes: 33_400_935,
    recommended: true,
    installed: false,
    installedBytes: null,
    installedAt: null,
  },
  {
    id: "en-es-it-pt",
    name: "English, Spanish, Italian, Portuguese",
    file: "en-es-it-pt.tzf",
    languages: [
      { code: "en", label: "English" },
      { code: "es", label: "Spanish" },
      { code: "it", label: "Italian" },
      { code: "pt", label: "Portuguese" },
    ],
    gzBytes: 32_201_841,
    recommended: false,
    installed: false,
    installedBytes: null,
    installedAt: null,
  },
  {
    id: "fr-de",
    name: "French, German",
    file: "fr-de.tzf",
    languages: [
      { code: "fr", label: "French" },
      { code: "de", label: "German" },
    ],
    gzBytes: 32_274_593,
    recommended: false,
    installed: false,
    installedBytes: null,
    installedAt: null,
  },
];

const INITIAL_STOCK_VOICES = NEUTTS_STOCK_VOICES.map((voice) => ({
  ...voice,
  installed: false,
}));

let voiceState: VoiceStateView = {
  settings: {
    schemaVersion: 1,
    sttPackId: "en-ru-uk",
    sttLanguage: "en",
    phoneTranscriptionMode: "auto",
    idleUnloadMs: 300_000,
    ttsVoiceId: "arthur",
    ttsLanguage: "en",
    ttsAutoSpeak: false,
  },
  packs: INITIAL_PACKS.map((p) => ({ ...p })),
  runtimeAvailable: true,
  runtimeLoaded: false,
  runtimeVariant: null,
  activeDictationId: null,
  downloadingPackId: null,
  modelsDir: "C:\\Users\\operator\\AppData\\Roaming\\LifeQuest\\voice-models\\tinyasr",
  tts: {
    workerAvailable: true,
    workerLoaded: false,
    modelsInstalled: false,
    cloningInstalled: false,
    hasHfToken: false,
    downloading: false,
    speakingId: null,
    stockVoices: INITIAL_STOCK_VOICES,
    customVoices: [],
    languages: NEUTTS_LANGUAGES,
    modelsDir: "C:\\Users\\operator\\AppData\\Roaming\\LifeQuest\\voice-models\\neutts-mini-1",
  },
};

const listeners = new Set<(event: VoiceEvent) => void>();
function emitVoice(event: VoiceEvent): void {
  for (const listener of listeners) listener(event);
}
let ttsRequestSeq = 0;
let activeTtsRequest: string | null = null;

function setTts(patch: Partial<VoiceStateView["tts"]>): VoiceStateView {
  voiceState = { ...voiceState, tts: { ...voiceState.tts, ...patch } };
  return voiceState;
}

function setTtsSettings(
  patch: Partial<VoiceStateView["settings"]>,
): VoiceStateView {
  voiceState = { ...voiceState, settings: { ...voiceState.settings, ...patch } };
  return voiceState;
}

const handle = installMockBridge({
  vaultGetSnapshot: () => ok(mockVaultSnapshot()),
  voice: {
    state: () => voiceState,
    updateSettings: (patch) => {
      setTtsSettings(patch);
      emitVoice({ type: "state", state: voiceState });
      return ok(voiceState);
    },
    downloadPack: (packId) => {
      voiceState = {
        ...voiceState,
        packs: voiceState.packs.map((pack) =>
          pack.id === packId
            ? {
                ...pack,
                installed: true,
                installedBytes: pack.gzBytes + 4_200_000,
                installedAt: "2026-12-31T09:15:00.000Z",
              }
            : pack,
        ),
        runtimeLoaded: true,
        runtimeVariant: "relaxed",
      };
      emitVoice({ type: "state", state: voiceState });
      return ok(voiceState);
    },
    removePack: (packId) => {
      voiceState = {
        ...voiceState,
        packs: voiceState.packs.map((pack) =>
          pack.id === packId
            ? {
                ...pack,
                installed: false,
                installedBytes: null,
                installedAt: null,
              }
            : pack,
        ),
      };
      emitVoice({ type: "state", state: voiceState });
      return ok(voiceState);
    },
    dictationStart: () => {
      const hasInstalled = voiceState.packs.some((p) => p.installed);
      if (!hasInstalled) {
        return fail(
          "No local speech model is installed. Open Settings → Voice to install TinyASR.",
        );
      }
      return ok({ sessionId: "dict-rig-1", language: voiceState.settings.sttLanguage });
    },
    dictationChunk: () => ok({ committedText: "", partialText: "" }),
    dictationStop: () =>
      ok({ text: "Plan Q1 review for Health and Finance." }),
    ttsSetHfToken: (token) => {
      if (!token.trim()) return fail("Hugging Face token must not be empty");
      setTts({ hasHfToken: true });
      emitVoice({ type: "state", state: voiceState });
      return ok(voiceState);
    },
    ttsClearHfToken: () => {
      setTts({ hasHfToken: false });
      emitVoice({ type: "state", state: voiceState });
      return ok(voiceState);
    },
    ttsDownloadModels: (opts) => {
      setTts({
        modelsInstalled: true,
        cloningInstalled: Boolean(opts?.includeCloning),
        workerAvailable: true,
        workerLoaded: false,
        downloading: false,
        stockVoices: INITIAL_STOCK_VOICES.map((voice) => ({
          ...voice,
          installed: true,
        })),
      });
      emitVoice({ type: "state", state: voiceState });
      return ok(voiceState);
    },
    ttsRemoveModels: () => {
      activeTtsRequest = null;
      setTts({
        modelsInstalled: false,
        cloningInstalled: false,
        workerLoaded: false,
        speakingId: null,
        stockVoices: INITIAL_STOCK_VOICES,
        customVoices: [],
      });
      setTtsSettings({ ttsVoiceId: "arthur" });
      emitVoice({ type: "state", state: voiceState });
      return ok(voiceState);
    },
    ttsSpeak: (opts) => {
      if (!voiceState.tts.modelsInstalled) {
        return fail(
          "NeuTTS Mini 1 models are not installed. Open Settings → Voice to download them.",
        );
      }
      ttsRequestSeq += 1;
      const requestId = `tts-rig-${ttsRequestSeq}`;
      activeTtsRequest = requestId;
      setTts({ speakingId: requestId });
      emitVoice({ type: "tts-state", requestId, status: "speaking" });
      emitVoice({ type: "state", state: voiceState });
      void opts;
      return ok({ requestId });
    },
    ttsStop: () => {
      if (activeTtsRequest) {
        const requestId = activeTtsRequest;
        activeTtsRequest = null;
        setTts({ speakingId: null });
        emitVoice({ type: "tts-state", requestId, status: "cancelled" });
        emitVoice({ type: "state", state: voiceState });
      }
      return ok(undefined);
    },
    ttsCloneVoice: (opts) => {
      if (!voiceState.tts.cloningInstalled) {
        return fail(
          "Voice cloning needs the optional encoder (~50 MB). Re-download NeuTTS Mini 1 with the cloning encoder enabled.",
        );
      }
      const voice: NeuTtsCustomVoiceView = {
        id: `custom-rig-${voiceState.tts.customVoices.length + 1}`,
        label: opts.name,
        language: opts.language,
        transcript: opts.transcript,
        file: `custom-rig-${voiceState.tts.customVoices.length + 1}.mtv`,
        createdAt: "2026-12-31T09:30:00.000Z",
      };
      setTts({ customVoices: [...voiceState.tts.customVoices, voice] });
      emitVoice({ type: "state", state: voiceState });
      return ok({ voice, warnings: ["Reference clip is short; quality may vary."] });
    },
    ttsDeleteCustomVoice: (voiceId) => {
      setTts({
        customVoices: voiceState.tts.customVoices.filter((v) => v.id !== voiceId),
      });
      if (voiceState.settings.ttsVoiceId === voiceId) {
        setTtsSettings({ ttsVoiceId: "arthur" });
      }
      emitVoice({ type: "state", state: voiceState });
      return ok(voiceState);
    },
    onEvent: (cb) => {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },
  },
});

(window as unknown as { __voiceHarness: unknown }).__voiceHarness = {
  calls: () => handle.calls,
  emitVoice,
};

function DictationProbe() {
  const [draft, setDraft] = useState("Draft:");
  const dictation = useChatDictation({
    sessionId: "sess-voice-rig",
    draft,
    setDraft,
    contextTitle: "Finance",
    contextDescription: "Dashboard",
  });

  return (
    <div
      data-testid="dictation-probe"
      style={{
        padding: "0.75rem 1rem",
        borderTop: "1px solid var(--border)",
        display: "flex",
        flexDirection: "column",
        gap: "0.4rem",
      }}
    >
      {dictation.notice ? (
        <div className="chat-panel__dictate-notice" data-testid="chat-dictate-notice">
          <span>{dictation.notice.message}</span>
          {dictation.notice.needsModel ? (
            <Link to="/settings?tab=voice">Settings → Voice</Link>
          ) : null}
        </div>
      ) : null}
      <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
        <input
          data-testid="dictation-draft-input"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          style={{ flex: 1 }}
        />
        <button
          type="button"
          className="chat-panel__dictate"
          data-testid="chat-dictate-btn"
          data-state={dictation.listening ? "listening" : "idle"}
          onClick={() => void dictation.toggle()}
        >
          {dictation.listening ? <MicOff size={15} /> : <Mic size={15} />}
        </button>
      </div>
    </div>
  );
}

function TtsProbe() {
  const tts = useChatTts();
  const turns = useMemo<TurnRecord[]>(
    () => [
      {
        turnId: "turn-rig-tts",
        sessionId: "sess-voice-rig",
        status: "completed",
        startedAt: 1_787_000_000_000,
        endedAt: 1_787_000_005_000,
        answer: "Companion reply for read-aloud proof with **bold** prose.",
        answerAt: 1_787_000_001_000,
        settled: true,
        blocks: [],
        notes: [],
        user: { text: "Read this aloud", at: 1_787_000_000_000 },
      },
    ],
    [],
  );
  return (
    <div
      data-testid="tts-probe"
      style={{
        padding: "0.6rem 1rem",
        borderTop: "1px solid var(--border)",
      }}
    >
      {tts.error ? (
        <div className="chat-tts-notice" data-testid="chat-tts-notice">
          <span>{tts.error}</span>
        </div>
      ) : null}
      <TurnTimeline
        turns={turns}
        capabilities={FULL_CAPABILITIES}
        companionName="Hermes"
        latestTurnId="turn-rig-tts"
        copied={null}
        onCopy={() => undefined}
        onToggleFold={() => undefined}
        speakingTurnId={tts.speakingTurnId}
        onSpeakTurn={(turnId, content) => void tts.toggle(turnId, content)}
      />
    </div>
  );
}

function HarnessApp() {
  const [activeView, setActiveView] = useState<SettingsViewId>("voice");
  const [query, setQuery] = useState("");

  return (
    <MemoryRouter initialEntries={["/settings?tab=voice"]}>
      <div
        className="settings-overlay"
        style={{
          position: "relative",
          inset: "auto",
          minHeight: "100vh",
          display: "flex",
          flexDirection: "column",
        }}
      >
        <div
          className="settings-overlay__panel"
          style={{ flex: 1, maxHeight: "none", display: "flex", flexDirection: "column" }}
        >
          <div style={{ padding: "0.75rem 1rem 0", display: "flex", gap: "0.5rem" }}>
            <input
              type="search"
              aria-label="Search settings"
              data-testid="voice-settings-search"
              placeholder="Search settings"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <SettingsContent
            activeView={activeView}
            onViewChange={setActiveView}
            query={query}
          />
          <DictationProbe />
          <TtsProbe />
        </div>
      </div>
    </MemoryRouter>
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("#root missing from voice-ui.html");

createRoot(root).render(
  <StrictMode>
    <ThemeProvider>
      <VaultProvider>
        <HarnessApp />
      </VaultProvider>
    </ThemeProvider>
  </StrictMode>,
);

(window as unknown as { voiceUiHarnessReady: Promise<void> }).voiceUiHarnessReady =
  new Promise<void>((resolve) => {
    const poll = () => {
      if (document.querySelector('[data-testid="settings-voice"]')) {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      } else {
        requestAnimationFrame(poll);
      }
    };
    requestAnimationFrame(poll);
  });
