/**
 * What `pi-endpoint.key` holds once decrypted, as pure functions.
 *
 * The key and the endpoint it was entered for travel together inside one
 * encrypted record: a binding kept in a separate plaintext file can be deleted
 * by anyone who edits the endpoint, which would silently rebind the key to a
 * new host. Electron-free so the format and the seal check can be unit-tested
 * without a keyring.
 */

export type PiKeyRecord = { key: string; endpoint: string | null };

/** The plaintext sealed into `pi-endpoint.key`. */
export function encodePiKeyRecord(endpoint: string, key: string): string {
  return JSON.stringify({ v: 2, endpoint: endpoint.trim(), key });
}

/**
 * Parse a decrypted key file.
 *
 * A bare string is a key sealed by a build that kept the endpoint in a separate
 * file: it returns with a null endpoint, which the caller adopts or migrates
 * once. Empty input and a JSON object naming no key are not a key at all.
 */
export function decodePiKeyRecord(plain: string): PiKeyRecord | null {
  if (!plain) return null;
  try {
    const parsed = JSON.parse(plain) as { key?: unknown; endpoint?: unknown };
    if (
      parsed &&
      typeof parsed === "object" &&
      typeof parsed.key === "string" &&
      parsed.key.trim()
    ) {
      return {
        key: parsed.key,
        endpoint:
          typeof parsed.endpoint === "string" && parsed.endpoint.trim()
            ? parsed.endpoint.trim()
            : null,
      };
    }
    return null;
  } catch {
    return { key: plain, endpoint: null };
  }
}

/**
 * True only when Electron's `safeStorage` really encrypts.
 *
 * On Linux without a keyring Electron reports `isEncryptionAvailable() === true`
 * while resolving to the `basic_text` backend, which writes plain base64. That is
 * not a seal, so the key is kept for the session rather than persisted.
 */
export function safeStorageIsReal(
  available: boolean,
  platform: string,
  backend: string | null | undefined,
): boolean {
  if (!available) return false;
  return !(platform === "linux" && backend === "basic_text");
}
