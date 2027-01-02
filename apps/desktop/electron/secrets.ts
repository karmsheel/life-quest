import { app, safeStorage } from "electron";
import fs from "node:fs/promises";
import path from "node:path";
import type { Result } from "@lifequest/vault-core";
import { atomicWriteFile, fileLockKey, withFileLock } from "@lifequest/vault-core";

/**
 * DOOR-02 / SUPP-05: this file holds OS-encrypted secrets, but on Linux without
 * a keyring `safeStorage` resolves to the `basic_text` backend, which is not
 * encryption at all. The file is therefore private to the operator's user by
 * mode, and a plaintext-backend warning is emitted once.
 */
const SECRET_FILE_MODE = 0o600;
const SECRET_DIR_MODE = 0o700;

let warnedPlaintextBackend = false;

/**
 * Linux without a keyring (GNOME Keyring/KWallet) makes Electron fall back to
 * `basic_text`: `isEncryptionAvailable()` is true, but the bytes are plain
 * base64. There is no better store available, so the app still works — but it
 * must not do so silently. Warn once per process, before the first encrypt or
 * decrypt.
 */
function warnIfSafeStorageIsPlaintext(): void {
  if (warnedPlaintextBackend) return;
  warnedPlaintextBackend = true;
  if (process.platform !== "linux") return;
  try {
    const backend = safeStorage.getSelectedStorageBackend?.();
    if (backend === "basic_text") {
      console.warn(
        "[secrets] OS keyring is unavailable; Electron safeStorage is using the " +
          "plaintext basic_text backend. Secrets in secrets.json are protected by " +
          "file permissions only. Install/unlock a keyring (gnome-keyring, kwallet) " +
          "to encrypt them.",
      );
    }
  } catch {
    /* An older Electron without the backend probe: nothing to decide. */
  }
}

async function bestEffortChmod(target: string, mode: number): Promise<void> {
  // Windows has no POSIX mode (chmod only toggles the read-only bit), and the
  // per-user ACL already protects the directory there.
  if (process.platform === "win32") return;
  try {
    await fs.chmod(target, mode);
  } catch {
    /* The caller's read/write surfaces a real failure. */
  }
}

/** The userData dir must be 0700; correct an existing one on the read path too. */
async function ensureUserDataDir(file: string): Promise<void> {
  const dir = path.dirname(file);
  await fs.mkdir(dir, { recursive: true, mode: SECRET_DIR_MODE });
  try {
    const st = await fs.stat(dir);
    if (st.isDirectory() && (st.mode & 0o777) !== SECRET_DIR_MODE) {
      await bestEffortChmod(dir, SECRET_DIR_MODE);
    }
  } catch {
    /* mkdir succeeded; the following write reports anything that matters. */
  }
}

async function hardenExistingFile(file: string): Promise<void> {
  try {
    const st = await fs.stat(file);
    if (st.isFile() && (st.mode & 0o777) !== SECRET_FILE_MODE) {
      await bestEffortChmod(file, SECRET_FILE_MODE);
    }
  } catch {
    /* No file yet: the first write creates it 0600. */
  }
}

/** vaultId → base64(encrypted) Hermes API key */
type SecretsFile = {
  hermesKeys: Record<string, string>;
  /**
   * vaultId → the base URL that key was entered for.
   *
   * LAWS/SECRETS.md §3: a stored key belongs to the endpoint it was entered for.
   * Kept beside the sealed key rather than in the vault, because the vault is
   * the file that can move the endpoint: a pair written together and read
   * together is the only form in which "this key was typed for that host" is
   * still true after a sync client edits `settings.json`.
   */
  hermesKeyEndpoints: Record<string, string>;
  adapterSecrets: Record<string, string>;
  /**
   * base64(encrypted) Hugging Face read-only token for gated NeuTTS Mini 1
   * model downloads. Machine-scoped (never vault-scoped), bound to
   * `https://huggingface.co`, and never returned to the renderer
   * (`LAWS/SECRETS.md`, `LAWS/VOICE.md`).
   */
  hfToken?: string;
};

function secretsPath(): string {
  return path.join(app.getPath("userData"), "secrets.json");
}

async function loadSecrets(): Promise<SecretsFile> {
  try {
    const file = secretsPath();
    const raw = await fs.readFile(file, "utf8");
    // DOOR-02: repair a file/dir left behind with umask-derived modes.
    await hardenExistingFile(file);
    await ensureUserDataDir(file);
    const parsed = JSON.parse(raw) as Partial<SecretsFile>;
    return {
      hermesKeys:
        parsed.hermesKeys && typeof parsed.hermesKeys === "object"
          ? parsed.hermesKeys
          : {},
      hermesKeyEndpoints:
        parsed.hermesKeyEndpoints && typeof parsed.hermesKeyEndpoints === "object"
          ? parsed.hermesKeyEndpoints
          : {},
      adapterSecrets:
        parsed.adapterSecrets && typeof parsed.adapterSecrets === "object"
          ? parsed.adapterSecrets
          : {},
      ...(typeof parsed.hfToken === "string" && parsed.hfToken.trim()
        ? { hfToken: parsed.hfToken }
        : {}),
    };
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") {
      return { hermesKeys: {}, hermesKeyEndpoints: {}, adapterSecrets: {} };
    }
    throw e;
  }
}

async function saveSecrets(data: SecretsFile): Promise<void> {
  const file = secretsPath();
  await ensureUserDataDir(file);
  // `atomicWriteFile` creates the temp 0600 and publishes it by rename; the
  // chmod after the rename also repairs an inode that predates this rule.
  await atomicWriteFile(file, `${JSON.stringify(data, null, 2)}\n`);
  await bestEffortChmod(file, SECRET_FILE_MODE);
}

function encryptString(plain: string): string {
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error(
      "OS secure storage is unavailable; cannot persist secret",
    );
  }
  warnIfSafeStorageIsPlaintext();
  const buf = safeStorage.encryptString(plain);
  return buf.toString("base64");
}

function decryptString(b64: string): string {
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error(
      "OS secure storage is unavailable; cannot read secret",
    );
  }
  warnIfSafeStorageIsPlaintext();
  const buf = Buffer.from(b64, "base64");
  return safeStorage.decryptString(buf);
}

/**
 * One chain per `secrets.json`, the same rule `pairing-secrets.ts` keeps for
 * its own file.
 *
 * Every mutator below is a read-modify-write of the whole file: load every key,
 * change one entry, write the rest back. Two that overlap — a legacy Hermes key
 * being stamped with its endpoint on a send while the operator saves a new key
 * or links an adapter — otherwise each writes a snapshot taken before the
 * other's change, and the loser's key is silently gone (an endpoint stamp can
 * revert the same way). The callers are spread across the vault queue and the
 * chat path, so the serialisation has to live here, at the file.
 *
 * Reads take no lock: the save publishes by atomic rename, so a reader sees one
 * whole snapshot, never half of an update.
 */
function withSecretsLock<T>(work: () => Promise<T>): Promise<T> {
  return withFileLock(fileLockKey(secretsPath()), work);
}

export async function hasHermesKey(vaultId: string): Promise<boolean> {
  const data = await loadSecrets();
  return Boolean(data.hermesKeys[vaultId]);
}

export function setHermesKey(
  vaultId: string,
  key: string,
  endpoint: string,
): Promise<Result<true>> {
  return withSecretsLock(async () => {
    try {
      const trimmed = key.trim();
      if (!trimmed) {
        return { ok: false, error: "API key must not be empty" };
      }
      const data = await loadSecrets();
      data.hermesKeys[vaultId] = encryptString(trimmed);
      // The pair is written together: a key saved against an endpoint nobody
      // recorded is a key the read path cannot check, which is the state this
      // stamp exists to end.
      const stamped = endpoint.trim();
      if (stamped) data.hermesKeyEndpoints[vaultId] = stamped;
      else delete data.hermesKeyEndpoints[vaultId];
      await saveSecrets(data);
      return { ok: true, value: true as const };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });
}

export function clearHermesKey(vaultId: string): Promise<Result<true>> {
  return withSecretsLock(async () => {
    try {
      const data = await loadSecrets();
      delete data.hermesKeys[vaultId];
      delete data.hermesKeyEndpoints[vaultId];
      await saveSecrets(data);
      return { ok: true, value: true as const };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });
}

/**
 * The endpoint a vault's key was entered for, or null when none was recorded.
 *
 * Null is the legacy state — a key written before this record existed — and the
 * caller adopts the endpoint it is being used against. See `storedKeyRefusal`.
 */
export async function hermesKeyEndpoint(vaultId: string): Promise<string | null> {
  const data = await loadSecrets();
  const endpoint = data.hermesKeyEndpoints[vaultId];
  return typeof endpoint === "string" && endpoint.trim() ? endpoint.trim() : null;
}

/**
 * Record the endpoint a legacy key is first used against.
 *
 * Only fills an absent record: re-stamping a key that already has one would turn
 * the binding into whatever the settings file said last, which is exactly the
 * thing it is there to catch.
 */
export function adoptHermesKeyEndpoint(
  vaultId: string,
  endpoint: string,
): Promise<void> {
  const trimmed = endpoint.trim();
  if (!trimmed) return Promise.resolve();
  return withSecretsLock(async () => {
    const data = await loadSecrets();
    if (data.hermesKeyEndpoints[vaultId]) return;
    if (!data.hermesKeys[vaultId]) return;
    data.hermesKeyEndpoints[vaultId] = trimmed;
    await saveSecrets(data);
  });
}

/** Returns decrypted key, or null if missing. Throws if decrypt fails. */
export async function getHermesKey(vaultId: string): Promise<string | null> {
  const data = await loadSecrets();
  const enc = data.hermesKeys[vaultId];
  if (!enc) return null;
  return decryptString(enc);
}

// KAR-59 adapter secrets
//
// Keyed by (vaultId, bindingId), not by bindingId alone. A Sheet or Notion
// binding id is the remote's own plaintext id, which sits in `registry.json`
// — a file a copied or shared vault carries. Keyed globally, a second vault
// naming the same sheet silently authenticated with the first vault's token on
// open, and unlinking there deleted the first vault's secret.
function adapterSecretKey(vaultId: string, bindingId: string): string {
  return `${vaultId}\u0000${bindingId}`;
}

/** Legacy read of a bare-bindingId entry written before secrets were vault-keyed. */
function legacyAdapterSecretKey(bindingId: string): string | null {
  // A scoped key contains a NUL; a bare binding id never does.
  return bindingId.includes("\u0000") ? null : bindingId;
}

export async function hasAdapterSecret(
  vaultId: string,
  bindingId: string,
): Promise<boolean> {
  const data = await loadSecrets();
  if (data.adapterSecrets[adapterSecretKey(vaultId, bindingId)]) return true;
  const legacy = legacyAdapterSecretKey(bindingId);
  return legacy !== null && Boolean(data.adapterSecrets[legacy]);
}

export function setAdapterSecret(
  vaultId: string,
  bindingId: string,
  secret: string,
): Promise<Result<true>> {
  return withSecretsLock(async () => {
    try {
      const trimmed = secret.trim();
      if (!trimmed) {
        return { ok: false, error: "Secret must not be empty" };
      }
      const data = await loadSecrets();
      data.adapterSecrets[adapterSecretKey(vaultId, bindingId)] = encryptString(trimmed);
      // Take over an unowned legacy entry so the old key stops being readable
      // by any other vault that names the same binding.
      const legacy = legacyAdapterSecretKey(bindingId);
      if (legacy !== null) delete data.adapterSecrets[legacy];
      await saveSecrets(data);
      return { ok: true, value: true as const };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });
}

export function clearAdapterSecret(
  vaultId: string,
  bindingId: string,
): Promise<Result<true>> {
  return withSecretsLock(async () => {
    try {
      const data = await loadSecrets();
      delete data.adapterSecrets[adapterSecretKey(vaultId, bindingId)];
      const legacy = legacyAdapterSecretKey(bindingId);
      if (legacy !== null) delete data.adapterSecrets[legacy];
      await saveSecrets(data);
      return { ok: true, value: true as const };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });
}

/** Returns decrypted adapter secret, or null if missing. */
export async function getAdapterSecret(
  vaultId: string,
  bindingId: string,
): Promise<string | null> {
  const data = await loadSecrets();
  const legacy = legacyAdapterSecretKey(bindingId);
  const enc =
    data.adapterSecrets[adapterSecretKey(vaultId, bindingId)] ??
    (legacy !== null ? data.adapterSecrets[legacy] : undefined);
  if (!enc) return null;
  return decryptString(enc);
}

// Hugging Face token (machine-scoped, for gated NeuTTS Mini 1 downloads)
//
// This token belongs to the installation, not to a vault: one operator accepts
// NeuTTS Mini 1's terms once on huggingface.co and pastes a read-only token
// into Settings → Voice. It is sealed with the same `safeStorage` path as the
// other secrets, never written into `vault/`, never sent to the renderer, and
// only ever attached to requests whose endpoint and origin are
// `https://huggingface.co` (`secretFetch` in `neutts-model-manager.ts`).

export async function hasHfToken(): Promise<boolean> {
  try {
    const data = await loadSecrets();
    return Boolean(data.hfToken);
  } catch {
    return false;
  }
}

export function setHfToken(token: string): Promise<Result<true>> {
  return withSecretsLock(async () => {
    try {
      const trimmed = token.trim();
      if (!trimmed) {
        return { ok: false, error: "Hugging Face token must not be empty" };
      }
      const data = await loadSecrets();
      data.hfToken = encryptString(trimmed);
      await saveSecrets(data);
      return { ok: true, value: true as const };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });
}

export function clearHfToken(): Promise<Result<true>> {
  return withSecretsLock(async () => {
    try {
      const data = await loadSecrets();
      delete data.hfToken;
      await saveSecrets(data);
      return { ok: true, value: true as const };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });
}

/**
 * Decrypted Hugging Face token, or null when none is stored. Main-process only:
 * never expose the return value over IPC.
 */
export async function getHfToken(): Promise<string | null> {
  const data = await loadSecrets();
  const enc = data.hfToken;
  if (!enc) return null;
  return decryptString(enc);
}
