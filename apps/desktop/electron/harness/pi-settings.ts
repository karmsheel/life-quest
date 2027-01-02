// Where a built-in companion's endpoint and credential live.
//
// The rule is LAWS/SECRETS.md: the key never enters the vault. So it lives in
// app userData, sealed by OS secure storage, in a file of its own — not in the
// prefs file, which is plain JSON, and not in `secrets.json`, which is keyed by
// vault. One companion, one endpoint, one key.
//
// The key and the endpoint it was entered for are sealed together, in one
// encrypted record: a binding kept in a separate plaintext file can be dropped
// by anyone who can edit the endpoint, which would silently rebind the key to
// a new host on the next read.
import { app, safeStorage } from "electron";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import {
  decodePiKeyRecord,
  encodePiKeyRecord,
  safeStorageIsReal,
} from "../../shared/pi-key-record.ts";

export type PiEndpointSettings = {
  /** OpenAI-compatible base URL, e.g. `http://localhost:11434/v1`. */
  baseUrl: string;
  /** The model this endpoint should run; empty until configured. */
  model: string;
  /** What the picker calls this endpoint. */
  providerName: string;
};

export const PI_DEFAULTS: PiEndpointSettings = {
  baseUrl: "https://api.openai.com/v1",
  model: "",
  providerName: "OpenAI-compatible",
};

const KEY_FILE_MODE = 0o600;
const KEY_DIR_MODE = 0o700;

function settingsPath(): string {
  return path.join(app.getPath("userData"), "pi-endpoint.json");
}

function keyPath(): string {
  return path.join(app.getPath("userData"), "pi-endpoint.key");
}

/**
 * Where a pre-binding key recorded its endpoint, in plaintext.
 *
 * Read only to adopt an existing install's key into the sealed record; every
 * write now carries the endpoint inside `pi-endpoint.key` and removes this file.
 */
function stampPath(): string {
  return path.join(app.getPath("userData"), "pi-endpoint.stamp.json");
}

export async function readPiSettings(): Promise<PiEndpointSettings> {
  try {
    const raw = await fs.readFile(settingsPath(), "utf8");
    const parsed = JSON.parse(raw) as Partial<PiEndpointSettings>;
    return {
      baseUrl:
        typeof parsed.baseUrl === "string" && parsed.baseUrl.trim()
          ? parsed.baseUrl.trim()
          : PI_DEFAULTS.baseUrl,
      model: typeof parsed.model === "string" ? parsed.model.trim() : "",
      providerName:
        typeof parsed.providerName === "string" && parsed.providerName.trim()
          ? parsed.providerName.trim()
          : PI_DEFAULTS.providerName,
    };
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return { ...PI_DEFAULTS };
    throw e;
  }
}

export async function writePiSettings(
  next: PiEndpointSettings,
): Promise<PiEndpointSettings> {
  const clean: PiEndpointSettings = {
    baseUrl: next.baseUrl.trim() || PI_DEFAULTS.baseUrl,
    model: next.model.trim(),
    providerName: next.providerName.trim() || PI_DEFAULTS.providerName,
  };
  const file = settingsPath();
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  await fs.writeFile(tmp, `${JSON.stringify(clean, null, 2)}\n`, "utf8");
  await fs.rename(tmp, file);
  return clean;
}

/** What `pi-endpoint.key` holds, once decrypted: `{ v, endpoint, key }`. */
function encryptionAvailable(): boolean {
  if (!safeStorage.isEncryptionAvailable()) return false;
  if (process.platform === "linux") {
    let backend: string | null | undefined;
    try {
      backend = safeStorage.getSelectedStorageBackend?.();
    } catch {
      // An Electron without the backend probe: isEncryptionAvailable answered.
    }
    return safeStorageIsReal(true, "linux", backend);
  }
  return safeStorageIsReal(true, process.platform, undefined);
}

async function writePrivateFile(file: string, body: string): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true, mode: KEY_DIR_MODE });
  const tmp = `${file}.${randomUUID()}.tmp`;
  await fs.writeFile(tmp, body, { encoding: "utf8", mode: KEY_FILE_MODE });
  await fs.rename(tmp, file);
  // Windows has no POSIX mode; the per-user ACL on userData is the boundary.
  if (process.platform !== "win32") {
    try {
      await fs.chmod(file, KEY_FILE_MODE);
    } catch {
      // The write itself succeeded; mode repair is best effort.
    }
  }
}

/** Decrypt `pi-endpoint.key`, whether it is the sealed record or a legacy key. */
async function readSealed(): Promise<{ key: string; endpoint: string | null } | null> {
  if (!encryptionAvailable()) return null;
  try {
    const file = keyPath();
    const b64 = await fs.readFile(file, "utf8");
    const plain = safeStorage.decryptString(Buffer.from(b64.trim(), "base64"));
    // Repair a key file an older build left with umask-derived permissions.
    if (process.platform !== "win32") {
      await fs.chmod(file, KEY_FILE_MODE).catch(() => undefined);
    }
    return decodePiKeyRecord(plain);
  } catch {
    return null;
  }
}

async function writeSealed(key: string, endpoint: string): Promise<void> {
  const sealed = safeStorage.encryptString(encodePiKeyRecord(endpoint, key));
  await writePrivateFile(keyPath(), `${sealed.toString("base64")}\n`);
  await removeLegacyStamp();
}

async function readLegacyStamp(): Promise<string | null> {
  try {
    const raw = await fs.readFile(stampPath(), "utf8");
    const parsed = JSON.parse(raw) as { endpoint?: unknown };
    return typeof parsed.endpoint === "string" && parsed.endpoint.trim()
      ? parsed.endpoint.trim()
      : null;
  } catch {
    return null;
  }
}

async function removeLegacyStamp(): Promise<void> {
  try {
    await fs.rm(stampPath(), { force: true });
  } catch {
    // Absent is the state a migrated stamp leaves behind.
  }
}

async function removeKeyFiles(): Promise<void> {
  try {
    await fs.rm(keyPath(), { force: true });
  } catch {
    // Already gone is the outcome the caller wanted.
  }
  await removeLegacyStamp();
}

/**
 * A key with nowhere safe to go.
 *
 * On a desktop with a keyring this never fills. On a headless bench (or a Linux
 * box with no libsecret) `safeStorage` has no real encryption, and the honest
 * answer is a session-only key rather than one written as plaintext beside the
 * prefs. The setup surface says "this session only" when it happens.
 */
let memoryKey: string | null = null;
let memoryEndpoint: string | null = null;

export function piKeyIsPersisted(): boolean {
  return encryptionAvailable();
}

export async function readPiKey(): Promise<string | null> {
  if (memoryKey) return memoryKey;
  const sealed = await readSealed();
  return sealed ? sealed.key : null;
}

export async function hasPiKey(): Promise<boolean> {
  if (memoryKey) return true;
  if (!encryptionAvailable()) return false;
  try {
    await fs.access(keyPath());
    return true;
  } catch {
    return false;
  }
}

/**
 * Save a key and bind it to the endpoint it was typed for.
 *
 * The endpoint is a required argument rather than an optional one: a caller
 * that forgot it would leave the key bound to nothing, which is the state this
 * record exists to end. Both travel inside the one encrypted blob.
 */
export async function writePiKey(
  key: string,
  endpoint: string,
): Promise<"persisted" | "session"> {
  const trimmed = key.trim();
  if (trimmed === "") {
    await clearPiKey();
    return "session";
  }
  if (!encryptionAvailable()) {
    // No real seal available: the key lives for this session only. Any older
    // sealed file is removed so the next launch does not resurrect a stale key.
    memoryKey = trimmed;
    memoryEndpoint = endpoint.trim() || null;
    await removeKeyFiles();
    return "session";
  }
  memoryKey = null;
  memoryEndpoint = null;
  await writeSealed(trimmed, endpoint);
  return "persisted";
}

/** The endpoint the stored key was entered for, or null when none is recorded. */
export async function readPiEndpointStamp(): Promise<string | null> {
  if (memoryKey) return memoryEndpoint;
  const sealed = await readSealed();
  if (sealed) {
    if (sealed.endpoint) return sealed.endpoint;
    // A sealed key from a build that kept its binding beside the key: move the
    // binding into the sealed record, so deleting a plaintext file can no
    // longer rebind the key to a new endpoint.
    const legacy = await readLegacyStamp();
    if (legacy) {
      await writeSealed(sealed.key, legacy).catch(() => undefined);
      return legacy;
    }
    return null;
  }
  return readLegacyStamp();
}

/**
 * Bind a key written before this record existed to the endpoint it is first
 * used against.
 *
 * Only fills an absent record, and only while a key is actually held: a stamp
 * written for a key that does not exist would refuse the next key the operator
 * types for a different endpoint. Same rule, and the same once-only shape, as
 * `adoptHermesKeyEndpoint`.
 */
export async function adoptPiKeyEndpoint(endpoint: string): Promise<void> {
  const trimmed = endpoint.trim();
  if (!trimmed) return;
  if (memoryKey) {
    if (!memoryEndpoint) memoryEndpoint = trimmed;
    return;
  }
  if (!encryptionAvailable()) return;
  const sealed = await readSealed();
  if (!sealed || sealed.endpoint || (await readLegacyStamp())) return;
  await writeSealed(sealed.key, trimmed);
}

export async function clearPiKey(): Promise<void> {
  memoryKey = null;
  memoryEndpoint = null;
  await removeKeyFiles();
}

/** True for a loopback endpoint, which may legitimately run without a key. */
export function isLoopbackEndpoint(baseUrl: string): boolean {
  try {
    const host = new URL(baseUrl).hostname;
    return host === "localhost" || host === "127.0.0.1" || host === "[::1]" || host === "::1";
  } catch {
    return false;
  }
}
