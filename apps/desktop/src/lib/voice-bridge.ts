import type { LifequestApi } from "./ipc";

/**
 * The voice bridge, or null when the current window does not model it.
 *
 * Voice is an optional surface: E2E harnesses stub `window.lifequest` with a
 * Proxy that answers unknown keys with `() => ok(null)`, so `api().voice` is a
 * function there rather than an object. Every voice caller goes through this
 * guard so a page that mounts next to voice (the chat dock, Settings) degrades
 * quietly instead of throwing in an effect and unmounting the tree.
 */
export function voiceBridge(): LifequestApi["voice"] | null {
  const voice = (window as unknown as { lifequest?: { voice?: unknown } }).lifequest
    ?.voice;
  if (!voice || typeof voice !== "object") return null;
  const candidate = voice as Partial<LifequestApi["voice"]>;
  if (
    typeof candidate.onEvent !== "function" ||
    typeof candidate.state !== "function" ||
    typeof candidate.ttsStop !== "function" ||
    typeof candidate.dictationStop !== "function"
  ) {
    return null;
  }
  return candidate as LifequestApi["voice"];
}
