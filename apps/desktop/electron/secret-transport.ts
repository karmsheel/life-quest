/**
 * Sealed Outbound Secret Transport (P5).
 *
 * Single choke point for every credentialed outbound HTTP request in the
 * Electron main process (`LAWS/SECRETS.md` §3, §5).
 *
 * Invariants enforced BEFORE a secret is ever read or sent:
 *   1. URL & scheme check (`endpointRefusal`): plain `http://` to any remote
 *      host is refused before `resolveSecret()` runs.
 *   2. Endpoint binding (`storedKeyRefusal`): a credential entered for one
 *      endpoint is refused if the target endpoint moved.
 *   3. Exact origin lock: when `endpointBase` (or `createBoundSecretFetcher`)
 *      is used, the resolved request URL MUST share the exact same `origin`
 *      (blocking `@evil.com`, `//evil.com`, and absolute-URL path smuggling).
 *   4. Lazy decryption: `binding.resolveSecret()` runs ONLY AFTER checks 1–3
 *      pass, so a refused request never touches OS secure storage.
 *   5. Redirect protection: every request runs with `redirect: "manual"`.
 *      By default, any 3xx redirect is refused (`REDIRECT_REFUSED`). When
 *      `allowSameOriginRedirects` is true, hops are capped at 3 and any
 *      cross-origin hop is refused (`CROSS_ORIGIN_REDIRECT`), closing both
 *      `Authorization` and custom-header (`X-Hermes-Session-Token`,
 *      `X-Hermes-Gateway-Ticket`) redirect exfiltration.
 *
 * Electron-free by design so every security rule is testable directly in plain
 * Node against real loopback HTTP servers.
 */
import { endpointRefusal, storedKeyRefusal } from "../shared/pi-endpoint.ts";

export type SecretTransportErrorCode =
  | "INVALID_URL"
  | "ENDPOINT_REFUSED"
  | "ORIGIN_MISMATCH"
  | "REDIRECT_REFUSED"
  | "CROSS_ORIGIN_REDIRECT"
  | "TOO_MANY_REDIRECTS";

export class SecretTransportError extends Error {
  readonly code: SecretTransportErrorCode;
  constructor(code: SecretTransportErrorCode, message: string) {
    super(message);
    this.name = "SecretTransportError";
    this.code = code;
  }
}

export type SecretBinding = {
  /**
   * The endpoint this credential was entered for, or `null` when the credential
   * predates endpoint stamping (remote plain-http is still refused).
   */
  boundEndpoint: string | null;
  /** Header name carrying the secret (default: `"Authorization"`). */
  headerName?: string;
  /** Header value prefix (default: `"Bearer "`). Pass `""` for raw tokens. */
  headerPrefix?: string;
  /**
   * Lazily resolves the secret ONLY AFTER all URL, scheme, and origin checks
   * pass. Returning `null` or `""` sends the request without the secret header.
   */
  resolveSecret: () => Promise<string | null> | string | null;
};

export type SecretFetchRequest = {
  /** Target absolute http/https URL. */
  url: string;
  /**
   * Base endpoint URL being contacted (e.g. `https://api.openai.com/v1`).
   * Verified to share the exact same origin as `url` and checked against
   * `binding.boundEndpoint`.
   */
  endpointBase?: string;
  /** Credential binding, or null/undefined for an unauthenticated checked fetch. */
  binding?: SecretBinding | null;
  /** Extra bindings (e.g. extra auth headers) evaluated under the same rules. */
  extraBindings?: readonly SecretBinding[];
  /** Standard Fetch options (`redirect` is always overridden to `"manual"`). */
  init?: RequestInit;
  /** Optional request timeout in milliseconds. */
  timeoutMs?: number;
  /**
   * Allow up to 3 same-origin 3xx redirects (re-checking origin & scheme on
   * every hop). Defaults to `false` (refuse all redirects on credentialed calls).
   */
  allowSameOriginRedirects?: boolean;
  /** Injectable fetch for tests; defaults to global `fetch`. */
  fetchImpl?: typeof fetch;
};

const MAX_SAME_ORIGIN_REDIRECTS = 3;

function parseHttpUrl(raw: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new SecretTransportError("INVALID_URL", `Invalid URL: ${raw}`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new SecretTransportError(
      "ENDPOINT_REFUSED",
      "The endpoint must be an http:// or https:// URL.",
    );
  }
  return parsed;
}

/**
 * Verify that `targetUrl` is allowed to receive credentials bound to
 * `boundEndpoint` (and shares `endpointBase`'s exact origin when given).
 *
 * Exported so SDK-driven transports (like Pi's model client) can run the exact
 * same gate as `secretFetch`.
 */
export function assertSecretEndpointAllowed(
  targetUrl: string,
  boundEndpoint: string | null,
  endpointBase?: string,
): URL {
  const target = parseHttpUrl(targetUrl);

  const targetRefusal = endpointRefusal(target.href);
  if (targetRefusal) {
    throw new SecretTransportError("ENDPOINT_REFUSED", targetRefusal);
  }

  const baseToCheck = endpointBase ?? target.href;
  if (endpointBase !== undefined) {
    const base = parseHttpUrl(endpointBase);
    if (base.origin !== target.origin) {
      throw new SecretTransportError(
        "ORIGIN_MISMATCH",
        `Refused outbound request: target origin ${target.origin} does not match bound base origin ${base.origin}.`,
      );
    }
  }

  const keyRefusal = storedKeyRefusal(baseToCheck, boundEndpoint);
  if (keyRefusal) {
    throw new SecretTransportError("ENDPOINT_REFUSED", keyRefusal);
  }

  return target;
}

function combinedSignal(
  callerSignal: AbortSignal | null | undefined,
  timeoutMs: number | undefined,
): AbortSignal | undefined {
  const timeoutSignal =
    typeof timeoutMs === "number" && timeoutMs > 0
      ? AbortSignal.timeout(timeoutMs)
      : undefined;
  if (callerSignal && timeoutSignal) {
    return AbortSignal.any([callerSignal, timeoutSignal]);
  }
  return callerSignal ?? timeoutSignal;
}

function isRedirectStatus(status: number): boolean {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308;
}

/**
 * Perform one sealed outbound HTTP request.
 *
 * Refuses disallowed schemes, moved endpoints, origin smuggling, and
 * unauthorized redirects before any secret leaves the process.
 */
export async function secretFetch(request: SecretFetchRequest): Promise<Response> {
  const bindings: SecretBinding[] = [];
  if (request.binding) bindings.push(request.binding);
  if (request.extraBindings) bindings.push(...request.extraBindings);

  // ── 1. Pre-decrypt URL, scheme, origin, and endpoint-binding checks ────────
  let currentUrl: URL;
  if (bindings.length > 0) {
    currentUrl = assertSecretEndpointAllowed(
      request.url,
      bindings[0]!.boundEndpoint,
      request.endpointBase,
    );
    for (let i = 1; i < bindings.length; i += 1) {
      assertSecretEndpointAllowed(
        request.url,
        bindings[i]!.boundEndpoint,
        request.endpointBase,
      );
    }
  } else {
    currentUrl = assertSecretEndpointAllowed(request.url, null, request.endpointBase);
  }

  // ── 2. Lazily resolve and inject bound secrets ONLY after checks pass ──────
  const headers = new Headers(request.init?.headers);
  for (const binding of bindings) {
    const headerName = binding.headerName ?? "Authorization";
    const headerPrefix = binding.headerPrefix ?? "Bearer ";
    const secret = await binding.resolveSecret();
    if (secret) {
      headers.set(headerName, `${headerPrefix}${secret}`);
    } else {
      headers.delete(headerName);
    }
  }

  // ── 3. Execute with manual redirect enforcement and bounded timeout ────────
  const doFetch = request.fetchImpl ?? fetch;
  const signal = combinedSignal(request.init?.signal, request.timeoutMs);
  const initialOrigin = currentUrl.origin;

  let method = request.init?.method;
  let body = request.init?.body;

  for (let hop = 0; hop <= MAX_SAME_ORIGIN_REDIRECTS; hop += 1) {
    const res = await doFetch(currentUrl.href, {
      ...request.init,
      ...(method !== undefined ? { method } : {}),
      ...(body !== undefined ? { body } : {}),
      headers,
      redirect: "manual",
      ...(signal ? { signal } : {}),
    });

    if (!isRedirectStatus(res.status)) {
      return res;
    }

    const location = res.headers.get("location");
    if (!request.allowSameOriginRedirects) {
      throw new SecretTransportError(
        "REDIRECT_REFUSED",
        `Refused ${res.status} redirect on credentialed request to ${currentUrl.origin}.`,
      );
    }
    if (!location) {
      throw new SecretTransportError(
        "REDIRECT_REFUSED",
        `Received ${res.status} redirect without Location header.`,
      );
    }
    if (hop >= MAX_SAME_ORIGIN_REDIRECTS) {
      throw new SecretTransportError(
        "TOO_MANY_REDIRECTS",
        `Exceeded ${MAX_SAME_ORIGIN_REDIRECTS} same-origin redirects.`,
      );
    }

    let nextUrl: URL;
    try {
      nextUrl = new URL(location, currentUrl);
    } catch {
      throw new SecretTransportError("REDIRECT_REFUSED", `Invalid redirect target: ${location}`);
    }
    if (nextUrl.origin !== initialOrigin) {
      throw new SecretTransportError(
        "CROSS_ORIGIN_REDIRECT",
        `Refused cross-origin redirect from ${initialOrigin} to ${nextUrl.origin}.`,
      );
    }
    const hopRefusal = endpointRefusal(nextUrl.href);
    if (hopRefusal) {
      throw new SecretTransportError("ENDPOINT_REFUSED", hopRefusal);
    }

    // 303 converts POST/PUT to GET and drops the body per RFC 9110.
    if (res.status === 303 && method && method.toUpperCase() !== "GET" && method.toUpperCase() !== "HEAD") {
      method = "GET";
      body = undefined;
    }
    currentUrl = nextUrl;
  }

  throw new SecretTransportError("TOO_MANY_REDIRECTS", "Redirect limit exceeded.");
}

export type BoundSecretFetcherConfig = {
  baseUrl: string;
  boundEndpoint: string | null;
  resolveSecret: () => Promise<string | null> | string | null;
  headerName?: string;
  headerPrefix?: string;
  timeoutMs?: number;
  allowSameOriginRedirects?: boolean;
  fetchImpl?: typeof fetch;
};

/**
 * Create a path-scoped fetcher bound permanently to `baseUrl`'s origin.
 *
 * Rejects absolute URLs, protocol-relative paths (`//evil.com`), and
 * userinfo smuggling (`@evil.com`) before decrypting the secret.
 */
export function createBoundSecretFetcher(
  config: BoundSecretFetcherConfig,
): (pathname: string, init?: RequestInit) => Promise<Response> {
  const cleanBase = config.baseUrl.trim().replace(/\/+$/, "");
  return async (pathname: string, init?: RequestInit): Promise<Response> => {
    const trimmed = pathname.trim();
    if (
      /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed) ||
      trimmed.startsWith("//") ||
      trimmed.startsWith("@")
    ) {
      throw new SecretTransportError(
        "ORIGIN_MISMATCH",
        `Refused non-relative request path on bound endpoint: ${pathname}`,
      );
    }
    const suffix = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
    const url = `${cleanBase}${suffix}`;
    return secretFetch({
      url,
      endpointBase: cleanBase,
      binding: {
        boundEndpoint: config.boundEndpoint,
        ...(config.headerName !== undefined ? { headerName: config.headerName } : {}),
        ...(config.headerPrefix !== undefined ? { headerPrefix: config.headerPrefix } : {}),
        resolveSecret: config.resolveSecret,
      },
      init,
      timeoutMs: config.timeoutMs,
      allowSameOriginRedirects: config.allowSameOriginRedirects,
      fetchImpl: config.fetchImpl,
    });
  };
}
