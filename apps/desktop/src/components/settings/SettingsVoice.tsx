import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Mic, Volume2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Toggle } from "@/components/ui/Toggle";
import { SettingsSection } from "@/components/ui/SettingsSection";
import { api } from "@/lib/ipc";
import { voiceBridge } from "@/lib/voice-bridge";
import type {
  NeuTtsCustomVoiceView,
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

const NEUTTS_PROGRESS_ID = "neutts-mini-1";

/**
 * Settings → Voice.
 *
 * Phase 1 manages Telegram's TinyASR local speech-to-text runtime and language
 * packs; Phase 2 manages Neuphonic's NeuTTS Mini 1 local text-to-speech models,
 * Hugging Face token (OS secure storage only), stock/cloned voices, and cloning.
 * Everything lives in app `userData/voice-models/`, never inside the vault.
 */
export function SettingsVoice() {
  const [state, setState] = useState<VoiceStateView | null>(null);
  const [progress, setProgress] = useState<VoiceDownloadProgress | null>(null);
  const [ttsProgress, setTtsProgress] = useState<VoiceDownloadProgress | null>(null);
  const [busyPackId, setBusyPackId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<{
    text: string;
    meta: string;
  } | null>(null);
  const [testingWav, setTestingWav] = useState(false);
  const wavInputRef = useRef<HTMLInputElement | null>(null);

  const [tokenInput, setTokenInput] = useState("");
  const [ttsBusy, setTtsBusy] = useState<
    "token" | "download" | "remove" | "test" | null
  >(null);
  const [includeCloning, setIncludeCloning] = useState(false);
  const [ttsActiveRequest, setTtsActiveRequest] = useState<string | null>(null);
  const [cloningBusy, setCloningBusy] = useState(false);
  const [cloneName, setCloneName] = useState("");
  const [cloneTranscript, setCloneTranscript] = useState("");
  const [cloneFile, setCloneFile] = useState<File | null>(null);
  const [cloneWarnings, setCloneWarnings] = useState<string[]>([]);
  const cloneFileRef = useRef<HTMLInputElement | null>(null);

  const refresh = useCallback(async () => {
    const voice = voiceBridge();
    if (!voice) return;
    const next = await voice.state();
    setState(next);
    if (!next.tts.speakingId) setTtsActiveRequest(null);
  }, []);

  useEffect(() => {
    const voice = voiceBridge();
    if (!voice) return;
    void refresh();
    return voice.onEvent((event) => {
      if (event.type === "state") {
        setState(event.state);
        if (!event.state.tts.speakingId) setTtsActiveRequest(null);
      } else if (event.type === "download") {
        if (event.progress.packId === NEUTTS_PROGRESS_ID) {
          setTtsProgress(
            event.progress.phase === "done" || event.progress.phase === "error"
              ? event.progress.phase === "error"
                ? event.progress
                : null
              : event.progress,
          );
        } else {
          setProgress(
            event.progress.phase === "done" || event.progress.phase === "error"
              ? null
              : event.progress,
          );
        }
      } else if (event.type === "tts-state") {
        if (event.status === "speaking") {
          setTtsActiveRequest(event.requestId);
        } else if (
          event.status === "done" ||
          event.status === "cancelled" ||
          event.status === "error" ||
          event.status === "idle"
        ) {
          if (event.status === "error" && event.error) setError(event.error);
          setTtsActiveRequest((current) =>
            event.requestId === null || current === event.requestId ? null : current,
          );
        }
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

  const allVoiceIds = useMemo(
    () => [
      ...(state?.tts.stockVoices ?? []).map((voice) => voice.id),
      ...(state?.tts.customVoices ?? []).map((voice) => voice.id),
    ],
    [state],
  );

  if (!state) {
    return (
      <p className="muted">
        {voiceBridge()
          ? "Loading local voice settings…"
          : "Voice settings are not available in this window."}
      </p>
    );
  }

  const tts = state.tts;
  const effectiveVoiceId = allVoiceIds.includes(state.settings.ttsVoiceId)
    ? state.settings.ttsVoiceId
    : allVoiceIds[0] ?? "arthur";
  const speaking = tts.speakingId !== null || ttsActiveRequest !== null;
  const installedStockVoices = tts.stockVoices.filter((voice) => voice.installed).length;
  const ttsStatusLabel = !tts.workerAvailable
    ? "Worker binary missing"
    : !tts.modelsInstalled
      ? "Not installed"
      : "Ready · NeuTTS Mini 1";
  const ttsStatusMeta = !tts.workerAvailable
    ? "neutts-worker is not present in resources/neutts/. Rebuild native/neutts-worker and ship it with the app."
    : !tts.modelsInstalled
      ? tts.hasHfToken
        ? "Token saved · download the model files below"
        : "Save a read-only Hugging Face token, then download the model files"
      : `24 kHz streaming · ${installedStockVoices} stock voice${
          installedStockVoices === 1 ? "" : "s"
        } ready · ${tts.workerLoaded ? "worker loaded" : "lazy-loads on first read aloud"}`;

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

  async function onSaveToken() {
    if (!tokenInput.trim()) return;
    setTtsBusy("token");
    setError(null);
    try {
      const res = await api().voice.ttsSetHfToken(tokenInput.trim());
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setState(res.value);
      setTokenInput("");
    } finally {
      setTtsBusy(null);
    }
  }

  async function onClearToken() {
    setTtsBusy("token");
    setError(null);
    try {
      const res = await api().voice.ttsClearHfToken();
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setState(res.value);
    } finally {
      setTtsBusy(null);
    }
  }

  async function onDownloadModels() {
    setTtsBusy("download");
    setError(null);
    setTtsProgress(null);
    try {
      const res = await api().voice.ttsDownloadModels({
        includeCloning,
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setState(res.value);
    } finally {
      setTtsBusy(null);
      setTtsProgress(null);
    }
  }

  async function onRemoveModels() {
    setTtsBusy("remove");
    setError(null);
    try {
      const res = await api().voice.ttsRemoveModels();
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setState(res.value);
    } finally {
      setTtsBusy(null);
    }
  }

  async function onSelectTtsVoice(ttsVoiceId: string) {
    setSaving(true);
    setError(null);
    try {
      const res = await api().voice.updateSettings({ ttsVoiceId });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setState(res.value);
    } finally {
      setSaving(false);
    }
  }

  async function onSelectTtsLanguage(ttsLanguage: string) {
    setSaving(true);
    setError(null);
    try {
      const res = await api().voice.updateSettings({ ttsLanguage });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setState(res.value);
    } finally {
      setSaving(false);
    }
  }

  async function onToggleAutoSpeak(ttsAutoSpeak: boolean) {
    setSaving(true);
    setError(null);
    try {
      const res = await api().voice.updateSettings({ ttsAutoSpeak });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setState(res.value);
    } finally {
      setSaving(false);
    }
  }

  async function onTestVoice() {
    if (!state) return;
    setError(null);
    if (speaking) {
      const res = await api().voice.ttsStop();
      if (!res.ok) setError(res.error);
      setTtsActiveRequest(null);
      await refresh();
      return;
    }
    setTtsBusy("test");
    try {
      const res = await api().voice.ttsSpeak({
        text: "This is LifeQuest speaking locally with NeuTTS Mini 1.",
        voiceId: effectiveVoiceId,
        language: state.settings.ttsLanguage,
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setTtsActiveRequest(res.value.requestId);
    } finally {
      setTtsBusy(null);
    }
  }

  async function onCreateVoice() {
    if (!state) return;
    if (!cloneFile) {
      setError("Choose a 5–8 second WAV recording to clone.");
      return;
    }
    if (!cloneName.trim()) {
      setError("Give the cloned voice a name.");
      return;
    }
    if (!cloneTranscript.trim()) {
      setError("Paste the transcript of the reference recording.");
      return;
    }
    setCloningBusy(true);
    setError(null);
    setCloneWarnings([]);
    try {
      const wavBytes = new Uint8Array(await cloneFile.arrayBuffer());
      const res = await api().voice.ttsCloneVoice({
        name: cloneName.trim(),
        transcript: cloneTranscript.trim(),
        language: state.settings.ttsLanguage,
        wavBytes,
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setCloneWarnings(res.value.warnings);
      setCloneName("");
      setCloneTranscript("");
      setCloneFile(null);
      if (cloneFileRef.current) cloneFileRef.current.value = "";
      await refresh();
    } finally {
      setCloningBusy(false);
    }
  }

  async function onDeleteCustomVoice(voice: NeuTtsCustomVoiceView) {
    setError(null);
    const res = await api().voice.ttsDeleteCustomVoice(voice.id);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setState(res.value);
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
      subtitle="On-device speech recognition (TinyASR) and local streaming speech synthesis (NeuTTS Mini 1). Models and cloned voices live in the app profile, never in the vault."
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
        </div>

        <div className="settings-voice__divider" role="separator" />

        <div className="settings-voice__status" role="status" data-testid="voice-tts-status">
          <div className="settings-voice__status-copy">
            <span className="settings-voice__status-title">
              <Volume2
                size={14}
                aria-hidden
                style={{ verticalAlign: "-2px", marginRight: "0.35rem" }}
              />
              Text to speech · NeuTTS Mini 1
            </span>
            <span className="settings-voice__status-meta">{ttsStatusMeta}</span>
          </div>
          <span
            className={`settings-voice__badge${
              tts.workerAvailable && tts.modelsInstalled
                ? " settings-voice__badge--active"
                : ""
            }`}
          >
            {ttsStatusLabel}
          </span>
        </div>

        <div className="settings-hermes settings-voice__tts">
          <div className="settings-field">
            <span>Hugging Face token</span>
            <p className="settings-card__desc">
              NeuTTS Mini 1 is a gated model. Accept the terms at{" "}
              <a
                href="https://huggingface.co/neuphonic/neutts-mini-1"
                target="_blank"
                rel="noreferrer"
              >
                huggingface.co/neuphonic/neutts-mini-1
              </a>
              , then paste a read-only token below. It is stored in OS secure
              storage, bound to huggingface.co, never written to the vault, and
              never shown again.
            </p>
            <div className="settings-voice__token-row">
              <input
                type="password"
                aria-label="Hugging Face token"
                data-testid="voice-hf-token-input"
                placeholder={
                  tts.hasHfToken
                    ? "Token saved — paste a new one to replace it"
                    : "hf_…"
                }
                value={tokenInput}
                autoComplete="off"
                spellCheck={false}
                onChange={(event) => setTokenInput(event.target.value)}
              />
              <div className="settings-hermes__actions">
                <Button
                  variant="primary"
                  data-testid="voice-hf-token-save"
                  disabled={!tokenInput.trim() || ttsBusy === "token"}
                  onClick={() => void onSaveToken()}
                >
                  Save token
                </Button>
                <Button
                  variant="outline"
                  data-testid="voice-hf-token-clear"
                  disabled={!tts.hasHfToken || ttsBusy === "token"}
                  onClick={() => void onClearToken()}
                >
                  Clear token
                </Button>
              </div>
            </div>
            <p className="settings-voice__token-state" data-testid="voice-hf-token-state">
              {tts.hasHfToken
                ? "Stored in OS secure storage · bound to huggingface.co"
                : "No Hugging Face token saved"}
            </p>
          </div>

          <div className="settings-field">
            <span>NeuTTS Mini 1 models</span>
            <p className="settings-card__desc">
              Core weights (~80 MB total) are downloaded from huggingface.co and
              every file is verified against SHA256SUMS before it is installed in
              {" "}
              {tts.modelsDir}. Nothing is written into the vault and the worker
              never sends telemetry.
            </p>
            <label className="settings-voice__check">
              <input
                type="checkbox"
                data-testid="voice-tts-include-cloning"
                checked={includeCloning}
                disabled={tts.cloningInstalled || ttsBusy === "download"}
                onChange={(event) => setIncludeCloning(event.target.checked)}
              />
              <span>
                Voice cloning encoder (+50 MB)
                {tts.cloningInstalled ? " · installed" : ""}
              </span>
            </label>
            <div className="settings-hermes__actions">
              <Button
                variant="primary"
                data-testid="voice-tts-download"
                disabled={ttsBusy === "download" || tts.downloading}
                onClick={() => void onDownloadModels()}
              >
                {ttsBusy === "download" || tts.downloading
                  ? "Downloading…"
                  : tts.modelsInstalled
                    ? tts.cloningInstalled
                      ? "Re-download models"
                      : "Repair or add encoder"
                    : "Download NeuTTS Mini 1 (~80 MB)"}
              </Button>
              {tts.modelsInstalled ? (
                <Button
                  variant="outline"
                  data-testid="voice-tts-remove"
                  disabled={ttsBusy === "remove" || speaking}
                  onClick={() => void onRemoveModels()}
                >
                  Remove models
                </Button>
              ) : null}
            </div>
            {ttsProgress ? (
              <div className="settings-voice__tts-progress" data-testid="voice-tts-progress">
                <div
                  className="settings-voice__progress"
                  role="progressbar"
                  aria-valuenow={ttsProgress.percent}
                  aria-valuemin={0}
                  aria-valuemax={100}
                >
                  <div
                    className="settings-voice__progress-fill"
                    style={{ width: `${ttsProgress.percent}%` }}
                  />
                </div>
                <span className="settings-voice__pack-meta">
                  {ttsProgress.file} · {ttsProgress.percent}%
                </span>
              </div>
            ) : null}
          </div>

          <div className="settings-voice__grid">
            <label className="settings-field">
              <span>Voice</span>
              <select
                aria-label="Speech voice"
                data-testid="voice-tts-voice-select"
                disabled={saving || tts.stockVoices.length === 0}
                value={effectiveVoiceId}
                onChange={(event) => void onSelectTtsVoice(event.target.value)}
              >
                <optgroup label="Stock voices">
                  {tts.stockVoices.map((voice) => (
                    <option key={voice.id} value={voice.id}>
                      {voice.label} · {voice.language}
                    </option>
                  ))}
                </optgroup>
                {tts.customVoices.length > 0 ? (
                  <optgroup label="Cloned voices">
                    {tts.customVoices.map((voice) => (
                      <option key={voice.id} value={voice.id}>
                        {voice.label} · {voice.language}
                      </option>
                    ))}
                  </optgroup>
                ) : null}
              </select>
            </label>

            <label className="settings-field">
              <span>Spoken language</span>
              <select
                aria-label="Spoken language"
                data-testid="voice-tts-language-select"
                disabled={saving || tts.languages.length === 0}
                value={state.settings.ttsLanguage}
                onChange={(event) => void onSelectTtsLanguage(event.target.value)}
              >
                {tts.languages.map((language) => (
                  <option key={language.code} value={language.code}>
                    {language.label} ({language.code})
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="settings-voice__toggle-row">
            <div className="settings-voice__toggle-copy">
              <span className="settings-voice__label">Auto-speak companion replies</span>
              <p className="settings-card__desc">
                Read new companion replies aloud automatically when NeuTTS Mini 1
                is ready.
              </p>
            </div>
            <Toggle
              label="Auto-speak companion replies"
              testId="voice-tts-autospeak"
              checked={state.settings.ttsAutoSpeak}
              disabled={saving}
              onChange={(next) => void onToggleAutoSpeak(next)}
            />
          </div>

          <div className="settings-field">
            <span>Test voice</span>
            <div className="settings-hermes__actions">
              <Button
                variant="outline"
                data-testid="voice-tts-test-btn"
                disabled={
                  ttsBusy === "test" ||
                  !tts.workerAvailable ||
                  !tts.modelsInstalled ||
                  (!speaking && ttsBusy !== null)
                }
                onClick={() => void onTestVoice()}
              >
                {speaking ? "Stop" : "Test voice"}
              </Button>
            </div>
            <p className="settings-card__desc">
              Streams 24 kHz speech through the out-of-process worker and stops
              instantly when you press Stop or start dictating.
            </p>
          </div>

          <div className="settings-field settings-voice__clone">
            <span>Clone a voice</span>
            {tts.cloningInstalled ? (
              <p className="settings-card__desc">
                Use a clean 5–8 second WAV recording and paste exactly what it says.
                NeuTTS quality warnings are shown verbatim.
              </p>
            ) : (
              <p className="settings-card__desc">
                Voice cloning needs the optional encoder (+50 MB). Tick the box in
                the download row above and download once to enable local cloning.
              </p>
            )}
            <div className="settings-voice__clone-form">
              <input
                type="text"
                aria-label="Cloned voice name"
                data-testid="voice-clone-name"
                placeholder="Voice name"
                value={cloneName}
                disabled={!tts.cloningInstalled || cloningBusy}
                onChange={(event) => setCloneName(event.target.value)}
              />
              <input
                type="text"
                aria-label="Transcript of the recording"
                data-testid="voice-clone-transcript"
                placeholder="Transcript of the recording"
                value={cloneTranscript}
                disabled={!tts.cloningInstalled || cloningBusy}
                onChange={(event) => setCloneTranscript(event.target.value)}
              />
              <input
                ref={cloneFileRef}
                type="file"
                accept=".wav,audio/wav"
                aria-label="Choose a WAV recording to clone"
                data-testid="voice-clone-file"
                disabled={!tts.cloningInstalled || cloningBusy}
                onChange={(event) => setCloneFile(event.target.files?.[0] ?? null)}
              />
              <div className="settings-hermes__actions">
                <Button
                  variant="outline"
                  data-testid="voice-clone-create"
                  disabled={
                    !tts.cloningInstalled ||
                    cloningBusy ||
                    !cloneFile ||
                    !cloneName.trim() ||
                    !cloneTranscript.trim()
                  }
                  onClick={() => void onCreateVoice()}
                >
                  {cloningBusy ? "Cloning…" : "Create voice"}
                </Button>
              </div>
            </div>
            {cloneWarnings.length > 0 ? (
              <ul className="settings-voice__warnings" data-testid="voice-clone-warnings">
                {cloneWarnings.map((warning, index) => (
                  <li key={index}>{warning}</li>
                ))}
              </ul>
            ) : null}
            {tts.customVoices.length > 0 ? (
              <ul className="settings-voice__custom" data-testid="voice-custom-list">
                {tts.customVoices.map((voice) => (
                  <li key={voice.id} className="settings-voice__custom-row">
                    <span>
                      {voice.label} · {voice.language}
                      <span className="settings-voice__pack-meta"> · {voice.id}</span>
                    </span>
                    <Button
                      variant="outline"
                      data-testid={`voice-custom-delete-${voice.id}`}
                      disabled={cloningBusy}
                      onClick={() => void onDeleteCustomVoice(voice)}
                    >
                      Delete
                    </Button>
                  </li>
                ))}
              </ul>
            ) : null}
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
