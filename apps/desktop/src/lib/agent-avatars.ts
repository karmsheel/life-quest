import { useSyncExternalStore } from "react";

/**
 * Operator-picked custom profile pictures for agents, keyed by agent id.
 *
 * Stored in localStorage as bounded data URLs (downscaled to at most 256px on
 * the long edge) so every `AgentMark` — in the chat switcher and in Settings —
 * renders synchronously on boot without an async flash and repaints live when
 * changed. Profile state, never vault state.
 *
 * Beside that store sits a second, deliberately *unpersisted* one: the pictures
 * of the Hermes Desktop profiles installed on this machine. Those belong to
 * Hermes, not to a vault — the operator may have ten vaults and one avatar per
 * profile — so they live in memory for the session and are re-read on every
 * boot. Copying them into localStorage would be a second copy of someone else's
 * data, and a few unbounded ones would spend the whole origin quota.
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

/**
 * What a mark may be pointed at: a base64 data URL (the shape this module
 * produces and persists) or an http(s) URL the multiplexer serves. A bare file
 * path would never load in the renderer, so it is refused rather than stored and
 * silently drawn blank.
 */
const IMAGE_URL_PREFIX =
  /^(data:image\/(png|jpeg|webp|gif);base64,|https?:\/\/)/i;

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

/* ——— Hermes Desktop profiles' own pictures (in memory, per session) ——— */

/**
 * The pictures Hermes Desktop already has for the profiles on this machine,
 * keyed by the agent id the app uses for that profile.
 *
 * A `Map` rather than an object so a profile named `__proto__` is a key like any
 * other, and a `Set` of listeners rather than a DOM event because nothing outside
 * this module may write it: the only writer is whoever read the profiles.
 */
const hermesDefaultAvatars = new Map<string, string>();
const hermesAvatarListeners = new Set<() => void>();

function notifyHermesAvatars(): void {
  for (const listener of hermesAvatarListeners) listener();
}

function subscribeHermesAvatars(onChange: () => void): () => void {
  hermesAvatarListeners.add(onChange);
  return () => {
    hermesAvatarListeners.delete(onChange);
  };
}

/**
 * Record (or forget) one profile's Hermes Desktop picture.
 *
 * A null, empty or unusable value forgets the entry, so a profile whose picture
 * was deleted in Hermes Desktop falls back to its mark here too. Nothing is
 * notified when the value is already what it would become — `useSyncExternalStore`
 * re-reads on every notify, and a scan that finds the same pictures twice must
 * not repaint the roster.
 */
export function setHermesDefaultAvatar(
  id: string,
  dataUrl: string | null,
): void {
  const cleanId = id.trim();
  if (!cleanId) return;
  const usable = typeof dataUrl === "string" && IMAGE_URL_PREFIX.test(dataUrl);
  const previous = hermesDefaultAvatars.get(cleanId);
  if (!usable) {
    if (previous === undefined) return;
    hermesDefaultAvatars.delete(cleanId);
  } else if (previous !== dataUrl) {
    hermesDefaultAvatars.set(cleanId, dataUrl);
  } else {
    return;
  }
  notifyHermesAvatars();
}

/**
 * Record a whole scan's worth of pictures in one pass, then notify once.
 *
 * A key mapped to null (or to something unusable) forgets that profile, which is
 * how a caller says "this one no longer has a picture" without clearing the rest.
 */
export function setHermesDefaultAvatars(
  entries: Record<string, string | null>,
): void {
  let changed = false;
  for (const [key, value] of Object.entries(entries)) {
    const cleanId = key.trim();
    if (!cleanId) continue;
    const usable = typeof value === "string" && IMAGE_URL_PREFIX.test(value);
    const previous = hermesDefaultAvatars.get(cleanId);
    if (!usable) {
      if (previous === undefined) continue;
      hermesDefaultAvatars.delete(cleanId);
      changed = true;
      continue;
    }
    if (previous === value) continue;
    hermesDefaultAvatars.set(cleanId, value);
    changed = true;
  }
  if (changed) notifyHermesAvatars();
}

/**
 * Reactive read of one profile's Hermes Desktop picture, or null.
 *
 * A plain string (or null) is returned, so the snapshot is stable by value and no
 * consumer needs a cached object. Nothing here touches localStorage: the picture
 * is a fact about the machine for as long as the app runs.
 */
export function useHermesDefaultAvatar(id: string): string | null {
  return useSyncExternalStore(
    subscribeHermesAvatars,
    () => hermesDefaultAvatars.get(id) ?? null,
    () => null,
  );
}

/* ——— Bounded pictures ——— */

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error("decode failed"));
    el.src = src;
  });
}

/**
 * Draw a decoded image onto a canvas bounded to `AVATAR_MAX_DIMENSION` and return
 * the PNG data URL.
 *
 * Every picture that reaches either store comes through here, which is what keeps
 * a 4000px Hermes Desktop portrait from spending a megabyte of the origin's
 * storage on one round face.
 */
function boundedPngDataUrl(img: HTMLImageElement): string | null {
  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;
  if (srcW <= 0 || srcH <= 0) return null;

  const scale = Math.min(1, AVATAR_MAX_DIMENSION / Math.max(srcW, srcH));
  const width = Math.max(1, Math.round(srcW * scale));
  const height = Math.max(1, Math.round(srcH * scale));

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0, width, height);

  const dataUrl = canvas.toDataURL("image/png");
  return DATA_IMAGE_PREFIX.test(dataUrl) ? dataUrl : null;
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
    const dataUrl = boundedPngDataUrl(await loadImage(objectUrl));
    if (!dataUrl) {
      return { ok: false, error: "That picture could not be read." };
    }
    return { ok: true, dataUrl };
  } catch {
    return { ok: false, error: "That picture could not be read." };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Re-bound a picture that arrived as a data URL — a Hermes Desktop profile's own
 * avatar, pulled across for the roster — into the same bounded PNG the picker
 * produces.
 *
 * It exists so that the one path that copies someone else's picture into
 * LifeQuest's store cannot smuggle a full-size image in: whatever the source
 * size, what comes back is at most `AVATAR_MAX_DIMENSION` on its long edge.
 */
export async function prepareAgentAvatarDataUrl(
  dataUrl: string,
): Promise<{ ok: true; dataUrl: string } | { ok: false; error: string }> {
  const source = typeof dataUrl === "string" ? dataUrl.trim() : "";
  if (!DATA_IMAGE_PREFIX.test(source)) {
    return { ok: false, error: "That picture could not be read." };
  }
  /* Base64 inflates by ~4/3, so this bounds the decoded copy to the same 5 MB the
     picker accepts before anything is handed to the decoder. */
  if (source.length > MAX_AVATAR_INPUT_BYTES * 1.34) {
    return { ok: false, error: "That picture is larger than 5 MB." };
  }

  try {
    const bounded = boundedPngDataUrl(await loadImage(source));
    if (!bounded) {
      return { ok: false, error: "That picture could not be read." };
    }
    return { ok: true, dataUrl: bounded };
  } catch {
    return { ok: false, error: "That picture could not be read." };
  }
}
