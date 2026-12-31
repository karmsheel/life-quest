import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Mic, Volume2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { SettingsSection } from "@/components/ui/SettingsSection";
import { api } from "@/lib/ipc";
import type {
  PhoneTranscriptionMode,
  VoiceDownloadProgress,
  VoiceStateView,
} from "@/vite-env";
import "./SettingsVoice.css";

function formatMegabytes(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const PHONE_MODE_OPTIONS: readonly {
  value: PhoneTranscriptionMode;
  label: string;
}[] = [
  { value: "auto", label: "Auto (Local TinyASR first, API fallback)" },
  { value: "local", label: "Local only (TinyASR)" },
  { value: "api", label: "Companion API" },
];

/**
 * Settings → Voice.
 *
 * Phase 1 manages Telegram's TinyASR local speech-to-text runtime and language
 * packs (stored in app `userData/voice-models/`, never inside the vault).
 * Phase 2 (NeuTTS Mini 1 local TTS) is surfaced here with its planned model
 * and Hugging Face token workflow.
 */
export function SettingsVoice() {
  const [state, setState] = useState<VoiceStateView | null>(null);
  const [progress, setProgress] = useState<VoiceDownloadProgress | null>(null);
  const [busyPackId, setBusyPackId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<{
    text: string;
    meta: string;
  } | null>(null);
  const [testingWav, setTestingWav] = useState(false);
  const wavInputRef = useRef<HTMLInputElement | null>(null);

  const refresh = useCallback(async () => {
    const next = await api().voice.state();
    setState(next);
  }, []);

  useEffect(() => {
    void refresh();
    return api().voice.onEvent((event) => {
      if (event.type === "state") {
        setState(event.state);
      } else if (event.type === "download") {
        setProgress(
          event.progress.phase === "done" || event.progress.phase === "error"
            ? null
            : event.progress,
        );
      }
    });
  }, [refresh]);

  const installedPacks = useMemo(
    () => (state?.packs ?? []).filter((pack) => pack.installed),
    [state],
  );

  const activePack = useMemo(
    () =>
      (state?.packs ?? []).find((p) => p.id === state?.settings.sttPackId) ??
      installedPacks[0] ??
      null,
    [state, installedPacks],
  );

  if (!state) {
    return <p className="muted">Loading local voice settings…</p>;
  }

  async function onInstallPack(packId: string) {
    setBusyPackId(packId);
    setError(null);
    try {
      const res = await api().voice.downloadPack(packId);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setState(res.value);
    } finally {
      setBusyPackId(null);
    }
  }

  async function onRemovePack(packId: string) {
    setBusyPackId(packId);
    setError(null);
    try {
      const res = await api().voice.removePack(packId);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setState(res.value);
    } finally {
      setBusyPackId(null);
    }
  }

  async function onSelectPack(packId: string) {
    setSaving(true);
    setError(null);
    try {
      const res = await api().voice.updateSettings({ sttPackId: packId });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setState(res.value);
    } finally {
      setSaving(false);
    }
  }

  async function onSelectLanguage(sttLanguage: string) {
    setSaving(true);
    setError(null);
    try {
      const res = await api().voice.updateSettings({ sttLanguage });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setState(res.value);
    } finally {
      setSaving(false);
    }
  }

  async function onSelectPhoneMode(phoneTranscriptionMode: PhoneTranscriptionMode) {
    setSaving(true);
    setError(null);
    try {
      const res = await api().voice.updateSettings({ phoneTranscriptionMode });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setState(res.value);
    } finally {
      setSaving(false);
    }
  }

  async function onTestWavFile(file: File) {
    setTestingWav(true);
    setError(null);
    setTestResult(null);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const res = await api().voice.transcribeWav(bytes);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      const rtfText =
        res.value.rtf > 0 ? `${(1 / res.value.rtf).toFixed(0)}× realtime` : "instant";
      setTestResult({
        text: res.value.text || "(No speech detected)",
        meta: `${res.value.language} · ${res.value.durationMs} ms (${rtfText})`,
      });
    } finally {
      setTestingWav(false);
    }
  }

  const runtimeSummary = !state.runtimeAvailable
    ? "TinyASR WASM runtime missing"
    : installedPacks.length === 0
      ? "Runtime ready · install a language pack below to enable local dictation"
      : state.runtimeLoaded
        ? `Loaded in memory (${state.runtimeVariant === "relaxed" ? "Relaxed SIMD" : "SIMD128"})`
        : "Ready · lazy-loads on first dictation and unloads after 5 min idle";

  return (
    <SettingsSection
      icon={<Mic size={18} aria-hidden />}
      title="Voice"
      subtitle="On-device speech recognition (TinyASR) and upcoming local speech synthesis (NeuTTS Mini 1). Models live in the app profile, never in the vault."
    >
      <div className="settings-voice" data-testid="settings-voice">
        <div className="settings-voice__status" role="status" data-testid="voice-runtime-status">
          <div className="settings-voice__status-copy">
            <span className="settings-voice__status-title">
              Speech to text · TinyASR (Apache 2.0)
            </span>
            <span className="settings-voice__status-meta">{runtimeSummary}</span>
          </div>
          <span
            className={`settings-voice__badge${
              installedPacks.length > 0 ? " settings-voice__badge--active" : ""
            }`}
          >
            {installedPacks.length > 0
              ? `${installedPacks.length} pack${installedPacks.length === 1 ? "" : "s"} installed`
              : "Not installed"}
          </span>
        </div>

        <div className="settings-hermes">
          <div className="settings-field">
            <span>Dictation language</span>
            <select
              aria-label="Dictation language"
              data-testid="voice-language-select"
              disabled={saving || !activePack || installedPacks.length === 0}
              value={state.settings.sttLanguage}
              onChange={(event) => void onSelectLanguage(event.target.value)}
            >
              {(activePack?.languages ?? [{ code: "en", label: "English" }]).map(
                (lang) => (
                  <option key={lang.code} value={lang.code}>
                    {lang.label} ({lang.code})
                  </option>
                ),
              )}
            </select>
            <p className="settings-card__desc">
              TinyASR recognizes one language per session. Active vault areas and
              page titles are passed as context hints automatically.
            </p>
          </div>

          <div className="settings-field">
            <span>Phone voice-note transcription</span>
            <select
              aria-label="Phone voice-note transcription"
              data-testid="voice-phone-mode-select"
              disabled={saving}
              value={state.settings.phoneTranscriptionMode}
              onChange={(event) =>
                void onSelectPhoneMode(event.target.value as PhoneTranscriptionMode)
              }
            >
              {PHONE_MODE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
            <p className="settings-card__desc">
              In Auto mode, uploaded phone WAV recordings transcribe offline with
              TinyASR whenever a language pack is installed. Raw audio is always
              preserved alongside its transcript.
            </p>
          </div>

          <div className="settings-field">
            <span>Language packs</span>
            <p className="settings-card__desc">
              Downloaded on demand from Telegram&apos;s public Hugging Face
              repository (~32–39 MB each, plus 1.9 MB Silero VAD once). No account
              or API key required.
            </p>
            <div className="settings-voice__packs" data-testid="voice-pack-list">
              {state.packs.map((pack) => {
                const isSelected = state.settings.sttPackId === pack.id;
                const isDownloading =
                  state.downloadingPackId === pack.id ||
                  (progress !== null && progress.packId === pack.id);
                const disabled =
                  busyPackId !== null || state.downloadingPackId !== null;
                return (
                  <div
                    key={pack.id}
                    className="settings-voice__pack"
                    data-testid={`voice-pack-${pack.id}`}
                    data-installed={pack.installed ? "true" : "false"}
                  >
                    <div className="settings-voice__pack-info">
                      <div className="settings-voice__pack-head">
                        <span className="settings-voice__pack-name">
                          {pack.name}
                        </span>
                        {pack.recommended ? (
                          <span className="settings-voice__badge">
                            Recommended
                          </span>
                        ) : null}
                        {pack.installed && isSelected ? (
                          <span className="settings-voice__badge settings-voice__badge--active">
                            Active
                          </span>
                        ) : null}
                      </div>
                      <span className="settings-voice__pack-meta">
                        {pack.installed && pack.installedBytes
                          ? `Installed · ${formatMegabytes(pack.installedBytes)} on disk`
                          : `${formatMegabytes(pack.gzBytes)} download · ${pack.languages
                              .map((l) => l.code)
                              .join(", ")}`}
                      </span>
                      {isDownloading && progress ? (
                        <div
                          className="settings-voice__progress"
                          role="progressbar"
                          aria-valuenow={progress.percent}
                          aria-valuemin={0}
                          aria-valuemax={100}
                        >
                          <div
                            className="settings-voice__progress-fill"
                            style={{ width: `${progress.percent}%` }}
                          />
                        </div>
                      ) : null}
                    </div>
                    <div className="settings-voice__pack-actions">
                      {pack.installed ? (
                        <>
                          {!isSelected ? (
                            <Button
                              variant="outline"
                              disabled={saving || disabled}
                              onClick={() => void onSelectPack(pack.id)}
                            >
                              Use
                            </Button>
                          ) : null}
                          <Button
                            variant="outline"
                            disabled={disabled}
                            onClick={() => void onRemovePack(pack.id)}
                          >
                            Remove
                          </Button>
                        </>
                      ) : (
                        <Button
                          variant={pack.recommended ? "primary" : "outline"}
                          disabled={disabled || !state.runtimeAvailable}
                          onClick={() => void onInstallPack(pack.id)}
                        >
                          {isDownloading ? "Downloading…" : "Install"}
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="settings-field settings-voice__test-box">
            <span>Test local transcription</span>
            <input
              ref={wavInputRef}
              type="file"
              accept=".wav,audio/wav"
              className="settings-voice__file-input"
              aria-label="Choose a WAV file to test"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void onTestWavFile(file);
                event.target.value = "";
              }}
            />
            <div className="settings-hermes__actions">
              <Button
                variant="outline"
                disabled={testingWav || installedPacks.length === 0}
                onClick={() => wavInputRef.current?.click()}
              >
                {testingWav ? "Transcribing…" : "Transcribe WAV file…"}
              </Button>
            </div>
            {testResult ? (
              <p className="settings-voice__test-output" data-testid="voice-test-result">
                {testResult.text}
                {"\n"}
                <span className="muted">{testResult.meta}</span>
              </p>
            ) : null}
          </div>

          <div className="settings-field">
            <span>
              <Volume2
                size={14}
                aria-hidden
                style={{ verticalAlign: "-2px", marginRight: "0.35rem" }}
              />
              Text to speech · NeuTTS Mini 1 (Phase 2)
            </span>
            <div className="settings-voice__phase2" data-testid="voice-tts-phase2">
              <strong>Planned for Phase 2.</strong> Local streaming TTS using
              Neuphonic&apos;s NeuTTS Mini 1 (~80 MB Q8 GGUF, 24 kHz streaming,
              20 stock voices + local voice cloning) via an isolated native
              worker with telemetry compiled off. You will enter your own
              read-only Hugging Face token here (stored in OS secure storage,
              never in the vault) to fetch the gated model files.
            </div>
          </div>

          {error ? (
            <p className="form-error" role="alert" data-testid="voice-error">
              {error}
            </p>
          ) : null}
        </div>
      </div>
    </SettingsSection>
  );
}
