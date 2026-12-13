import { useSyncExternalStore } from "react";

/**
 * Operator-picked custom profile pictures for agents, keyed by agent id.
 *
 * Stored in localStorage as bounded data URLs (downscaled to at most 256px on
 * the long edge) so every `AgentMark` — in the chat switcher and in Settings —
 * renders synchronously on boot without an async flash and repaints live when
 * changed. Profile state, never vault state.
 */

export const AGENT_AVATARS_STORAGE_KEY = "lifequest-agent-avatars";
export const AGENT_AVATARS_CHANGED_EVENT = "lifequest-agent-avatars-changed";

const MAX_AVATAR_INPUT_BYTES = 5 * 1024 * 1024;
const AVATAR_MAX_DIMENSION = 256;

const ALLOWED_IMAGE_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
]);

const DATA_IMAGE_PREFIX = /^data:image\/(png|jpeg|webp|gif);base64,/i;

export type AgentAvatarMap = Readonly<Record<string, string>>;

const EMPTY_MAP: AgentAvatarMap = Object.freeze({});

/** Cached snapshot for `useSyncExternalStore` referential stability. */
let cachedRaw: string | null | undefined;
let cachedMap: AgentAvatarMap = EMPTY_MAP;

function parseAvatarMap(raw: string | null): AgentAvatarMap {
  if (!raw) return EMPTY_MAP;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return EMPTY_MAP;
    }
    const next: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed)) {
      const id = key.trim();
      if (id && typeof value === "string" && DATA_IMAGE_PREFIX.test(value)) {
        next[id] = value;
      }
    }
    return Object.keys(next).length > 0 ? Object.freeze(next) : EMPTY_MAP;
  } catch {
    return EMPTY_MAP;
  }
}

/** Read every custom agent picture currently stored. */
export function readAgentAvatars(): AgentAvatarMap {
  try {
    const raw = window.localStorage.getItem(AGENT_AVATARS_STORAGE_KEY);
    if (raw === cachedRaw) return cachedMap;
    cachedRaw = raw;
    cachedMap = parseAvatarMap(raw);
    return cachedMap;
  } catch {
    return EMPTY_MAP;
  }
}

/** Read one agent's custom picture, or null when it wears the shipped mark. */
export function readAgentAvatar(id: string): string | null {
  return readAgentAvatars()[id] ?? null;
}

function persistAvatarMap(next: Record<string, string>): void {
  const keys = Object.keys(next);
  try {
    if (keys.length === 0) {
      window.localStorage.removeItem(AGENT_AVATARS_STORAGE_KEY);
      cachedRaw = null;
      cachedMap = EMPTY_MAP;
    } else {
      const raw = JSON.stringify(next);
      window.localStorage.setItem(AGENT_AVATARS_STORAGE_KEY, raw);
      cachedRaw = raw;
      cachedMap = Object.freeze({ ...next });
    }
  } catch {
    /* Storage full or unavailable: keep the in-memory copy for this window. */
    cachedRaw = undefined;
    cachedMap = keys.length > 0 ? Object.freeze({ ...next }) : EMPTY_MAP;
  }
  window.dispatchEvent(new CustomEvent(AGENT_AVATARS_CHANGED_EVENT));
}

/** Save a custom picture for one agent and notify every mounted mark. */
export function writeAgentAvatar(id: string, dataUrl: string): void {
  const cleanId = id.trim();
  if (!cleanId || !DATA_IMAGE_PREFIX.test(dataUrl)) return;
  const current = readAgentAvatars();
  persistAvatarMap({ ...current, [cleanId]: dataUrl });
}

/** Remove an agent's custom picture so it returns to its shipped mark. */
export function clearAgentAvatar(id: string): void {
  const cleanId = id.trim();
  if (!cleanId) return;
  const current = readAgentAvatars();
  if (!(cleanId in current)) return;
  const next = { ...current };
  delete next[cleanId];
  persistAvatarMap(next);
}

/** Subscribe to custom avatar changes in this window or another. */
export function subscribeAgentAvatars(onChange: () => void): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.key === AGENT_AVATARS_STORAGE_KEY || event.key === null) {
      cachedRaw = undefined;
      onChange();
    }
  };
  window.addEventListener(AGENT_AVATARS_CHANGED_EVENT, onChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(AGENT_AVATARS_CHANGED_EVENT, onChange);
    window.removeEventListener("storage", onStorage);
  };
}

/** Reactive read of one agent's custom picture, or null when using default. */
export function useAgentAvatar(id: string): string | null {
  const avatars = useSyncExternalStore(
    subscribeAgentAvatars,
    readAgentAvatars,
    () => EMPTY_MAP,
  );
  return avatars[id] ?? null;
}

/**
 * Validate and downscale an operator-picked image file into a compact data URL.
 */
export async function prepareAgentAvatarFile(
  file: File,
): Promise<{ ok: true; dataUrl: string } | { ok: false; error: string }> {
  if (!ALLOWED_IMAGE_TYPES.has(file.type)) {
    return {
      ok: false,
      error: "Choose a PNG, JPEG, WebP, or GIF image.",
    };
  }
  if (file.size > MAX_AVATAR_INPUT_BYTES) {
    return {
      ok: false,
      error: "That picture is larger than 5 MB.",
    };
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("decode failed"));
      el.src = objectUrl;
    });

    const srcW = img.naturalWidth || img.width;
    const srcH = img.naturalHeight || img.height;
    if (srcW <= 0 || srcH <= 0) {
      return { ok: false, error: "That picture could not be read." };
    }

    const scale = Math.min(1, AVATAR_MAX_DIMENSION / Math.max(srcW, srcH));
    const width = Math.max(1, Math.round(srcW * scale));
    const height = Math.max(1, Math.round(srcH * scale));

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      return { ok: false, error: "That picture could not be read." };
    }
    ctx.drawImage(img, 0, 0, width, height);

    const dataUrl = canvas.toDataURL("image/png");
    if (!DATA_IMAGE_PREFIX.test(dataUrl)) {
      return { ok: false, error: "That picture could not be read." };
    }
    return { ok: true, dataUrl };
  } catch {
    return { ok: false, error: "That picture could not be read." };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
