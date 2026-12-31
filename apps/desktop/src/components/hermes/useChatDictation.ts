import { useCallback, useEffect, useRef, useState } from "react";
import { startMicCapture, type MicCaptureHandle } from "@/lib/voice-capture";
import { voicePlayback } from "@/lib/voice-playback";
import { voiceBridge } from "@/lib/voice-bridge";

export type DictationNotice = {
  message: string;
  needsModel: boolean;
};

function mergeDraft(prefix: string, spoken: string): string {
  const cleanPrefix = prefix.trimEnd();
  const cleanSpoken = spoken.trim();
  if (!cleanSpoken) return prefix;
  if (!cleanPrefix) return cleanSpoken;
  return `${cleanPrefix} ${cleanSpoken}`;
}

export function useChatDictation(options: {
  sessionId: string | null;
  draft: string;
  setDraft: (value: string) => void;
  contextTitle?: string;
  contextDescription?: string;
}) {
  const [listening, setListening] = useState(false);
  const [notice, setNotice] = useState<DictationNotice | null>(null);

  const captureRef = useRef<MicCaptureHandle | null>(null);
  const dictationIdRef = useRef<string | null>(null);
  const prefixRef = useRef<string>("");
  const setDraftRef = useRef(options.setDraft);
  setDraftRef.current = options.setDraft;
  const draftRef = useRef(options.draft);
  draftRef.current = options.draft;

  const stop = useCallback(async () => {
    const capture = captureRef.current;
    const activeId = dictationIdRef.current;
    captureRef.current = null;
    dictationIdRef.current = null;
    setListening(false);

    if (capture) {
      await capture.stop().catch(() => undefined);
    }
    if (activeId) {
      const finished = await voiceBridge()
        ?.dictationStop(activeId)
        .catch(() => null);
      if (finished && finished.ok && finished.value.text.trim()) {
        setDraftRef.current(mergeDraft(prefixRef.current, finished.value.text));
      }
    }
  }, []);

  // Listen for streaming dictation updates pushed from main's TinyASR worker.
  useEffect(() => {
    const voice = voiceBridge();
    if (!voice) return;
    return voice.onEvent((event) => {
      if (event.type !== "dictation") return;
      if (!dictationIdRef.current || event.sessionId !== dictationIdRef.current) {
        return;
      }
      const combined = [event.committedText, event.partialText]
        .map((s) => s.trim())
        .filter(Boolean)
        .join(" ");
      if (combined) {
        setDraftRef.current(mergeDraft(prefixRef.current, combined));
      }
    });
  }, []);

  // Clean up mic and session on chat switch or unmount.
  useEffect(() => {
    return () => {
      void stop();
    };
  }, [options.sessionId, stop]);

  const toggle = useCallback(async () => {
    if (listening || dictationIdRef.current) {
      await stop();
      return;
    }
    if (!options.sessionId) return;

    const voice = voiceBridge();
    if (!voice) {
      setNotice({
        message: "Voice dictation is not available in this window.",
        needsModel: false,
      });
      return;
    }

    // Barge-in: never let the microphone record LifeQuest's own speaker.
    voicePlayback.stop();
    await voice.ttsStop().catch(() => undefined);

    setNotice(null);
    prefixRef.current = draftRef.current;

    const started = await voice.dictationStart({
      context: {
        title: options.contextTitle,
        description: options.contextDescription,
      },
    });
    if (!started.ok) {
      const needsModel = /settings\s*(?:→|->)\s*voice|no local speech model/i.test(
        started.error,
      );
      setNotice({ message: started.error, needsModel });
      return;
    }

    const sessionId = started.value.sessionId;
    dictationIdRef.current = sessionId;

    try {
      const capture = await startMicCapture({
        onChunk: (pcm16k) => {
          if (dictationIdRef.current !== sessionId) return;
          void voice.dictationChunk(sessionId, pcm16k);
        },
      });
      captureRef.current = capture;
      setListening(true);
    } catch (error) {
      dictationIdRef.current = null;
      await voice.dictationStop(sessionId).catch(() => undefined);
      setNotice({
        message:
          error instanceof Error
            ? error.message
            : "Microphone access was refused.",
        needsModel: false,
      });
    }
  }, [
    listening,
    options.contextDescription,
    options.contextTitle,
    options.sessionId,
    stop,
  ]);

  const clearNotice = useCallback(() => setNotice(null), []);

  return {
    listening,
    notice,
    toggle,
    stop,
    clearNotice,
  };
}
