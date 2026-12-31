import { useCallback, useEffect, useRef, useState } from "react";
import { voicePlayback } from "@/lib/voice-playback";
import { voiceBridge } from "@/lib/voice-bridge";

export type ChatTtsController = {
  /** The turn currently being read aloud, if any. */
  speakingTurnId: string | null;
  /** Last refusal (e.g. models not installed), shown quietly in the dock. */
  error: string | null;
  clearError: () => void;
  toggle: (turnId: string, markdown: string) => Promise<void>;
  stop: () => Promise<void>;
};

/**
 * Chat read-aloud controller for NeuTTS Mini 1.
 *
 * Streams PCM chunks from main into Web Audio and tracks which assistant turn is
 * speaking so its action row can flip between Read aloud and Stop. Stopping is
 * local-first: the player is silenced immediately, then main cancels the worker
 * so the stream aborts at the next audio callback.
 */
export function useChatTts(): ChatTtsController {
  const [speakingTurnId, setSpeakingTurnId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const activeRef = useRef<{ requestId: string; turnId: string } | null>(null);

  const stopLocal = useCallback(async () => {
    const active = activeRef.current;
    activeRef.current = null;
    setSpeakingTurnId(null);
    voicePlayback.stop();
    await voiceBridge()
      ?.ttsStop()
      .catch(() => undefined);
    void active;
  }, []);

  useEffect(() => {
    const voice = voiceBridge();
    if (!voice) return;
    return voice.onEvent((event) => {
      if (event.type === "tts-audio") {
        const active = activeRef.current;
        if (!active || active.requestId !== event.requestId) return;
        voicePlayback.enqueueBase64Pcm(event.pcmBase64, event.sampleRate);
        return;
      }
      if (event.type === "tts-state") {
        const active = activeRef.current;
        if (event.status === "speaking") {
          return;
        }
        if (event.status === "error") {
          if (!active || active.requestId === event.requestId) {
            activeRef.current = null;
            setSpeakingTurnId(null);
            voicePlayback.stop();
            if (event.error) setError(event.error);
          }
          return;
        }
        if (active && active.requestId === event.requestId) {
          activeRef.current = null;
          // Keep the tail playing: `done` only means main finished streaming.
          if (event.status === "cancelled") {
            setSpeakingTurnId(null);
            voicePlayback.stop();
          } else {
            setSpeakingTurnId(null);
            if (!voicePlayback.isPlaying()) voicePlayback.stop();
          }
        }
      }
    });
  }, []);

  useEffect(() => {
    return () => {
      activeRef.current = null;
      voicePlayback.stop();
    };
  }, []);

  const toggle = useCallback(
    async (turnId: string, markdown: string) => {
      const active = activeRef.current;
      if (active && active.turnId === turnId) {
        await stopLocal();
        return;
      }
      if (active) {
        await stopLocal();
      }
      setError(null);
      const voice = voiceBridge();
      if (!voice) {
        setError("Read aloud is not available in this window.");
        return;
      }
      const result = await voice
        .ttsSpeak({ text: markdown, turnId })
        .catch((err: unknown) => ({
          ok: false as const,
          error: err instanceof Error ? err.message : "Could not start read aloud.",
        }));
      if (!result.ok) {
        activeRef.current = null;
        setSpeakingTurnId(null);
        setError(result.error);
        return;
      }
      activeRef.current = { requestId: result.value.requestId, turnId };
      setSpeakingTurnId(turnId);
    },
    [stopLocal],
  );

  const stop = useCallback(async () => {
    await stopLocal();
  }, [stopLocal]);

  const clearError = useCallback(() => setError(null), []);

  return { speakingTurnId, error, clearError, toggle, stop };
}
