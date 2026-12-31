/**
 * Typed E2E harness for Settings → Voice and live dictation hook behavior,
 * driven by `voice-ui.electron.mjs`.
 */
import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, Link } from "react-router-dom";
import { Mic, MicOff } from "lucide-react";
import { SettingsContent } from "@/components/settings/SettingsContent";
import { ThemeProvider } from "@/components/theme/ThemeProvider";
import { VaultProvider } from "@/state/VaultProvider";
import { useChatDictation } from "@/components/hermes/useChatDictation";
import type { SettingsViewId } from "@/lib/settings-views";
import type { VoiceEvent, VoicePackView, VoiceStateView } from "@/vite-env";
import { installMockBridge, mockVaultSnapshot, ok, fail } from "./mock-bridge";
import "@/styles/global.css";
import "@/components/hermes/ChatDictation.css";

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
  ttsStatus: "phase-2-planned",
};

const listeners = new Set<(event: VoiceEvent) => void>();
function emitVoice(event: VoiceEvent): void {
  for (const listener of listeners) listener(event);
}

const handle = installMockBridge({
  vaultGetSnapshot: () => ok(mockVaultSnapshot()),
  voice: {
    state: () => voiceState,
    updateSettings: (patch) => {
      voiceState = {
        ...voiceState,
        settings: { ...voiceState.settings, ...patch },
      };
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
