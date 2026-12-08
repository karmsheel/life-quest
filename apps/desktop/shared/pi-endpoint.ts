/**
 * Where a built-in companion's key may travel, as pure functions.
 *
 * Shared, not main-process-only: the settings form and the main process must
 * answer the same question — "is this endpoint the one the key was entered for,
 * and may the key go there at all?" — and two copies of a credential rule drift
 * until one of them stops holding. Electron-free on purpose, so the rigs and the
 * unit tests bundle it on its own.
 *
 * Two rules, both about the credential rather than the request:
 *
 *   * A stored key belongs to the endpoint it was entered for. A save that moves
 *     the endpoint without a new key would otherwise carry the old one to the new
 *     host — a typo in the field is enough to hand it to a stranger.
 *   * The key rides the `authorization` header, so a remote endpoint must be
 *     https. Plain http is fine for this machine or its own network, where a
 *     local model server lives and no secret is travelling.
 *
 * Both rules are the law's (LAWS/SECRETS.md §3, §5) and neither belongs to one
 * harness: the vault's legacy Hermes chat asks the same two questions about its
 * own base URL, and `storedKeyRefusal` is the one answer they share.
 */

/**
 * The endpoint a key belongs to, for comparison only.
 *
 * `https://api.openai.com/v1` and `https://api.openai.com/v1/` are the same
 * endpoint, and a host that differs only in case is the same host — a comparison
 * that noticed those would retire a key the operator never moved.
 */
export function canonicalEndpoint(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, "").toLowerCase();
}

/** True when a save moves the endpoint a key was entered for. */
export function endpointMoved(previous: string, next: string): boolean {
  return canonicalEndpoint(previous) !== canonicalEndpoint(next);
}

/**
 * A host whose plain-text http is this machine or the operator's own network.
 *
 * A local model server (Ollama on the bench, LM Studio on the LAN) speaks http
 * and carries no secret worth protecting; `*.local` is mDNS, which is the same
 * network.
 */
function isLocalHost(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) return true;
  if (host.includes(":")) {
    // IPv6: loopback, unique-local (fc00::/7) and link-local (fe80::/10).
    return host === "::1" || /^f[cd][0-9a-f]{0,2}:/.test(host) || /^fe[89ab][0-9a-f]?:/.test(host);
  }
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!v4) return false;
  const a = Number(v4[1]);
  const b = Number(v4[2]);
  return (
    a === 127 ||
    a === 10 ||
    (a === 192 && b === 168) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 169 && b === 254)
  );
}

/**
 * Why this endpoint may not receive the stored key, in the operator's words.
 *
 * `null` means the endpoint is fine. The sentence is shown as it is written —
 * Settings shows one line, so it names the cause and the fix together.
 */
export function endpointRefusal(baseUrl: string): string | null {
  let url: URL;
  try {
    url = new URL(baseUrl.trim());
  } catch {
    return "That endpoint is not a URL — it should start with https://.";
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return "The endpoint must be an http:// or https:// URL.";
  }
  if (url.protocol === "http:" && !isLocalHost(url.hostname)) {
    return "Use https:// for a remote endpoint — plain http would send the key in clear text.";
  }
  return null;
}

/**
 * Why the key stored for this endpoint may not be sent to this one.
 *
 * The URL rule and the binding rule answered together, because they are asked on
 * the same line of the same function and a caller that applied one without the
 * other would still hand the key to a stranger. Called at the moment of use, not
 * only when a form is submitted: the endpoint can move without any save path
 * running — a vault's settings file is a file in a synced folder, and a sync
 * client, an editor or another tool can rewrite it between two turns.
 *
 * `storedEndpoint` is the endpoint the key was entered for, or null for a key
 * that predates the record. A null is not a refusal: that key was written by a
 * build with no field to re-enter it, so refusing would leave the operator with
 * a path that cannot be repaired — the caller adopts the current endpoint once
 * and every later read is checked against it.
 */
export function storedKeyRefusal(
  baseUrl: string,
  storedEndpoint: string | null,
): string | null {
  const urlRefusal = endpointRefusal(baseUrl);
  if (urlRefusal) return urlRefusal;
  if (storedEndpoint && endpointMoved(storedEndpoint, baseUrl)) {
    return "The saved key was entered for a different endpoint. Enter it again for this one.";
  }
  return null;
}

