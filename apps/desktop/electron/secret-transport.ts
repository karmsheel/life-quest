/**
 * Sealed Outbound Secret Transport (P5).
 *
 * Single choke point and dial gate for every credentialed outbound transport
 * in the Electron main process — HTTP (`secretFetch`), WebSocket
 * (`buildSecretWebSocketDial`), and SDK providers (`authorizeSecretDial`) —
 * enforcing `LAWS/SECRETS.md` §3, §5.
 *
 * Invariants enforced BEFORE a secret is ever read or sent:
 *   1. URL & scheme check (`endpointRefusal`): plain `http://` (and `ws://`)
 *      to any remote host is refused before `resolveSecret()` runs.
 *   2. Endpoint binding (`storedKeyRefusal`): a credential entered for one
 *      endpoint is refused if the target endpoint moved.
 *   3. Exact origin lock: when `endpointBase` (or `createBoundSecretFetcher`
 *      / `buildSecretWebSocketDial`) is used, the resolved request URL MUST
 *      share the exact same `origin` (blocking `@evil.com`, `//evil.com`, and
 *      absolute-URL path smuggling).
 *   4. Branded dial target (`AllowedDialUrl`): every gated helper returns a
 *      branded URL so WebSocket and SDK callers cannot dial an unchecked string.
 *   5. Lazy decryption: `resolveSecret()` runs ONLY AFTER checks 1–3 pass, so
 *      a refused request never touches OS secure storage.
 *   6. Redirect protection: every HTTP request runs with `redirect: "manual"`.
 *      By default, any 3xx redirect is refused (`REDIRECT_REFUSED`). When
 *      `allowSameOriginRedirects` is true, hops are capped at 3 and any
 *      cross-origin hop is refused (`CROSS_ORIGIN_REDIRECT`), closing both
 *      `Authorization` and custom-header (`X-Hermes-Session-Token`,
 *      `X-Hermes-Gateway-Ticket`) redirect exfiltration.
 *
 * Electron-free by design so every security rule is testable directly in plain
 * Node against real loopback HTTP/WS servers.
 */
import { endpointRefusal, storedKeyRefusal } from "../shared/pi-endpoint.ts";

declare const ALLOWED_DIAL_URL_BRAND: unique symbol;

/**
 * A URL that has passed the single credential dial gate
 * (`assertSecretEndpointAllowed` / `authorizeSecretDial` /
 * `buildSecretWebSocketDial`).
 *
 * Transports that carry credentials accept this branded type rather than a raw
 * string so a new door cannot send a key or token without the scheme, origin,
 * and endpoint-binding check running first.
 */
export type AllowedDialUrl = URL & {
  readonly [ALLOWED_DIAL_URL_BRAND]: "allowed";
};

function brandAllowedUrl(url: URL): AllowedDialUrl {
  return url as AllowedDialUrl;
}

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

function assertRelativePathname(pathname: string): string {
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
  return trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
}

/**
 * Verify that `targetUrl` is allowed to receive credentials bound to
 * `boundEndpoint` (and shares `endpointBase`'s exact origin when given), and
 * return it as a branded `AllowedDialUrl`.
 *
 * Single dial gate shared by HTTP (`secretFetch`), WebSocket
 * (`buildSecretWebSocketDial`), and SDK (`authorizeSecretDial`) transports.
 */
export function assertSecretEndpointAllowed(
  targetUrl: string,
  boundEndpoint: string | null,
  endpointBase?: string,
): AllowedDialUrl {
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

  return brandAllowedUrl(target);
}

/**
 * Non-throwing refusal check through the same single dial gate, for connection
 * parsers that skip disallowed entries instead of throwing.
 */
export function secretEndpointRefusal(
  targetUrl: string,
  boundEndpoint: string | null = null,
  endpointBase?: string,
): string | null {
  try {
    assertSecretEndpointAllowed(targetUrl, boundEndpoint, endpointBase);
    return null;
  } catch (err) {
    if (err instanceof SecretTransportError) return err.message;
    return err instanceof Error ? err.message : String(err);
  }
}

export type SecretDialRequest<TSecret = string | null> = {
  /** Target absolute http/https URL (e.g. an SDK provider's baseUrl). */
  url: string;
  /** Optional base endpoint URL whose exact origin must match `url`. */
  endpointBase?: string;
  /** Endpoint the credential was entered for, or `null` for legacy keys. */
  boundEndpoint: string | null;
  /**
   * Lazily resolves the credential ONLY AFTER `assertSecretEndpointAllowed`
   * passes, so a refused target never decrypts or reads a secret.
   */
  resolveSecret: () => Promise<TSecret> | TSecret;
};

export type AuthorizedSecretDial<TSecret = string | null> = {
  url: AllowedDialUrl;
  secret: TSecret;
};

/**
 * Gate a non-HTTP (e.g. SDK) dial: verify scheme, origin, and endpoint binding
 * FIRST, and only then resolve the secret.
 */
export async function authorizeSecretDial<TSecret = string | null>(
  request: SecretDialRequest<TSecret>,
): Promise<AuthorizedSecretDial<TSecret>> {
  const url = assertSecretEndpointAllowed(
    request.url,
    request.boundEndpoint,
    request.endpointBase,
  );
  const secret = await request.resolveSecret();
  return { url, secret };
}

export type SecretWebSocketCredentialMode =
  | {
      kind: "subprotocol-prefix";
      prefix: string;
      /** Error message to throw when `resolveSecret()` yields an empty value. */
      missingError?: string;
    }
  | {
      kind: "query-param";
      name: string;
    };

export type SecretWebSocketDialRequest = {
  /** Base http/https URL of the server (e.g. `https://host/prefix` or `http://127.0.0.1:8642`). */
  baseUrl: string;
  /** Relative WebSocket pathname (e.g. `"/api/ws"`). */
  pathname: string;
  /** Endpoint the credential belongs to, or `null`. */
  boundEndpoint: string | null;
  /** Base WebSocket subprotocols (e.g. `["hermes-gateway-v1"]`). */
  subprotocols: readonly string[];
  /** Lazily resolves the token/ticket ONLY AFTER the dial gate passes. */
  resolveSecret?: () => Promise<string | null> | string | null;
  /** How the resolved secret attaches to the WebSocket handshake. */
  credentialMode?: SecretWebSocketCredentialMode;
};

export type AuthorizedWebSocketDial = {
  url: AllowedDialUrl;
  subprotocols: string[];
};

/**
 * Single credential dial gate for outbound WebSockets.
 *
 * Enforces scheme (`wss:` for remote, `ws:` only for loopback/LAN), exact
 * origin lock against `baseUrl`, and `boundEndpoint` matching BEFORE resolving
 * any ticket or session token, and returns a branded `AllowedDialUrl`.
 */
export async function buildSecretWebSocketDial(
  request: SecretWebSocketDialRequest,
): Promise<AuthorizedWebSocketDial> {
  const cleanBase = request.baseUrl.trim().replace(/\/+$/, "");
  const suffix = assertRelativePathname(request.pathname);
  const allowedHttp = assertSecretEndpointAllowed(
    `${cleanBase}${suffix}`,
    request.boundEndpoint,
    cleanBase,
  );

  const wsUrl = new URL(allowedHttp.href);
  wsUrl.protocol = allowedHttp.protocol === "https:" ? "wss:" : "ws:";

  const subprotocols = [...request.subprotocols];
  if (request.resolveSecret && request.credentialMode) {
    const secret = await request.resolveSecret();
    if (request.credentialMode.kind === "subprotocol-prefix") {
      if (!secret) {
        if (request.credentialMode.missingError) {
          throw new Error(request.credentialMode.missingError);
        }
      } else {
        subprotocols.push(`${request.credentialMode.prefix}${secret}`);
      }
    } else if (secret) {
      wsUrl.searchParams.set(request.credentialMode.name, secret);
    }
  }

  return {
    url: brandAllowedUrl(wsUrl),
    subprotocols,
  };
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
    const suffix = assertRelativePathname(pathname);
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
