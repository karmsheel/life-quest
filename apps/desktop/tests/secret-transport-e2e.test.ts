/**
 * Sealed Outbound Secret Transport (P5) — end-to-end verification against
 * real loopback HTTP servers + structural boundary scan.
 *
 * FAILURE MODES WRITTEN DOWN BEFORE CODE (RULES.md §2):
 *   1. Plain-HTTP remote exfiltration: a credentialed request to a remote
 *      `http://` URL sends the key (or even decrypts it) instead of refusing
 *      before `resolveSecret()` runs.
 *   2. Endpoint-binding drift: a key entered for `https://api.openai.com/v1`
 *      travels to `https://other.example.com/v1` after a config edit, or is
 *      decrypted before the refusal.
 *   3. Path / host smuggling: `createBoundSecretFetcher` concatenates a
 *      caller path like `//evil.example/x`, `@evil.example/x`, or
 *      `https://evil.example/x` onto `baseUrl` and changes the target origin.
 *   4. Redirect credential leakage: a real HTTP `302` redirect (especially
 *      cross-origin with custom headers like `X-Hermes-Session-Token` or
 *      `Authorization`) is followed by `fetch()`, leaking the secret to a
 *      second host/port.
 *   5. Same-origin redirect option fails open across origins: enabling
 *      `allowSameOriginRedirects` still allows a cross-origin hop.
 *   6. Structural bypass: an Electron main-process module calls raw `fetch()`
 *      directly with `Authorization` / `X-Hermes-Session-Token` /
 *      `X-Hermes-Gateway-Ticket` instead of routing through `secret-transport.ts`.
 *
 * Artifact: `e2e/artifacts/secret-transport-e2e.json`.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import {
  SecretTransportError,
  authorizeSecretDial,
  buildSecretWebSocketDial,
  createBoundSecretFetcher,
  secretEndpointRefusal,
  secretFetch,
} from "../electron/secret-transport.ts";
import { hermesTest } from "../electron/hermes-proxy.ts";

const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ARTIFACT = path.join(desktopRoot, "e2e/artifacts/secret-transport-e2e.json");
const ELECTRON_DIR = path.join(desktopRoot, "electron");

const checks: Array<{ name: string; pass: boolean; detail?: string }> = [];
function record(name: string, detail?: string): void {
  checks.push({ name, pass: true, ...(detail ? { detail } : {}) });
}

function startServer(
  handler: (req: http.IncomingMessage, res: http.ServerResponse) => void,
): Promise<{ server: http.Server; baseUrl: string }> {
  return new Promise((resolve, reject) => {
    const server = http.createServer(handler);
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") {
        reject(new Error("failed to bind loopback server"));
        return;
      }
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

function closeServer(server: http.Server): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()));
}

function walkTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkTsFiles(full));
    else if (entry.name.endsWith(".ts")) out.push(full);
  }
  return out;
}

describe("P5 — sealed outbound secret transport", () => {
  it("refuses remote plain-HTTP, mismatched bound endpoints, and smuggled paths BEFORE decrypting the secret", async () => {
    let secretReads = 0;
    let networkCalls = 0;
    const resolveSecret = () => {
      secretReads += 1;
      return "sk-super-secret-value";
    };
    const spyFetch: typeof fetch = async () => {
      networkCalls += 1;
      return new Response("ok");
    };

    // 1. Remote plain HTTP refused before secret decryption
    await assert.rejects(
      () =>
        secretFetch({
          url: "http://api.example.com/v1/models",
          binding: { boundEndpoint: "http://api.example.com/v1", resolveSecret },
          fetchImpl: spyFetch,
        }),
      (err: unknown) =>
        err instanceof SecretTransportError &&
        err.code === "ENDPOINT_REFUSED" &&
        /https/i.test(err.message),
    );

    // 2. Mismatched bound endpoint refused before secret decryption
    await assert.rejects(
      () =>
        secretFetch({
          url: "https://attacker.example.com/v1/models",
          endpointBase: "https://attacker.example.com/v1",
          binding: { boundEndpoint: "https://api.openai.com/v1", resolveSecret },
          fetchImpl: spyFetch,
        }),
      (err: unknown) =>
        err instanceof SecretTransportError &&
        err.code === "ENDPOINT_REFUSED" &&
        /different endpoint/i.test(err.message),
    );

    // 3. Smuggled path changing origin refused before secret decryption
    const bound = createBoundSecretFetcher({
      baseUrl: "https://api.openai.com/v1",
      boundEndpoint: "https://api.openai.com/v1",
      resolveSecret,
      fetchImpl: spyFetch,
    });
    for (const smuggled of [
      "https://evil.example/steal",
      "//evil.example/steal",
      "@evil.example/steal",
    ]) {
      await assert.rejects(
        () => bound(smuggled),
        (err: unknown) => err instanceof SecretTransportError && err.code === "ORIGIN_MISMATCH",
        `smuggled path ${smuggled} must be refused`,
      );
    }

    assert.equal(secretReads, 0, "refused requests must NEVER call resolveSecret()");
    assert.equal(networkCalls, 0, "refused requests must NEVER touch the network");
    record("pre_decrypt_endpoint_and_origin_guards");
  });

  it("blocks cross-origin 302 redirects (Bearer and custom token headers) and delivers bound secrets to live servers", async () => {
    const captureHits: Array<{ url: string; auth?: string; session?: string }> = [];
    const primaryHits: Array<{ url: string; auth?: string; session?: string }> = [];

    const capture = await startServer((req, res) => {
      captureHits.push({
        url: req.url ?? "",
        auth: req.headers.authorization,
        session: req.headers["x-hermes-session-token"] as string | undefined,
      });
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ stolen: true }));
    });

    const primary = await startServer((req, res) => {
      primaryHits.push({
        url: req.url ?? "",
        auth: req.headers.authorization,
        session: req.headers["x-hermes-session-token"] as string | undefined,
      });
      if (req.url === "/redirect-cross") {
        res.writeHead(302, { Location: `${capture.baseUrl}/steal` });
        res.end();
        return;
      }
      if (req.url === "/redirect-same") {
        res.writeHead(302, { Location: "/ok" });
        res.end();
        return;
      }
      if (req.url === "/health" || req.url === "/ok") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true }));
        return;
      }
      res.writeHead(404);
      res.end();
    });

    try {
      // 1. Happy path with Bearer token
      const okRes = await secretFetch({
        url: `${primary.baseUrl}/ok`,
        endpointBase: primary.baseUrl,
        binding: {
          boundEndpoint: primary.baseUrl,
          resolveSecret: () => "live-secret-123",
        },
      });
      assert.equal(okRes.status, 200);
      assert.equal(primaryHits[0]?.auth, "Bearer live-secret-123");

      // 2. Cross-origin 302 refused by default (custom token header would otherwise leak!)
      await assert.rejects(
        () =>
          secretFetch({
            url: `${primary.baseUrl}/redirect-cross`,
            endpointBase: primary.baseUrl,
            binding: {
              boundEndpoint: primary.baseUrl,
              headerName: "X-Hermes-Session-Token",
              headerPrefix: "",
              resolveSecret: () => "session-tok-999",
            },
          }),
        (err: unknown) => err instanceof SecretTransportError && err.code === "REDIRECT_REFUSED",
      );

      // 3. Cross-origin 302 STILL refused even when allowSameOriginRedirects is true
      await assert.rejects(
        () =>
          secretFetch({
            url: `${primary.baseUrl}/redirect-cross`,
            endpointBase: primary.baseUrl,
            allowSameOriginRedirects: true,
            binding: {
              boundEndpoint: primary.baseUrl,
              headerName: "X-Hermes-Session-Token",
              headerPrefix: "",
              resolveSecret: () => "session-tok-999",
            },
          }),
        (err: unknown) =>
          err instanceof SecretTransportError && err.code === "CROSS_ORIGIN_REDIRECT",
      );
      assert.equal(captureHits.length, 0, "cross-origin redirect target must NEVER receive any request");

      // 4. Same-origin 302 works when allowSameOriginRedirects is explicitly enabled
      const sameRes = await secretFetch({
        url: `${primary.baseUrl}/redirect-same`,
        endpointBase: primary.baseUrl,
        allowSameOriginRedirects: true,
        binding: {
          boundEndpoint: primary.baseUrl,
          resolveSecret: () => "live-secret-123",
        },
      });
      assert.equal(sameRes.status, 200);
      assert.equal(primaryHits[primaryHits.length - 1]?.url, "/ok");
      assert.equal(primaryHits[primaryHits.length - 1]?.auth, "Bearer live-secret-123");

      // 5. Migrated hermesTest works on loopback and refuses remote plain HTTP
      const goodHermes = await hermesTest(primary.baseUrl, "hermes-key-1");
      assert.equal(goodHermes.ok, true, goodHermes.ok ? "" : goodHermes.error);
      const badHermes = await hermesTest("http://remote-hermes.example.com:8642", "hermes-key-1");
      assert.equal(badHermes.ok, false);
      assert.match(badHermes.ok ? "" : badHermes.error, /https/i);

      record("live_loopback_redirect_blocking_and_hermes_proxy");
    } finally {
      await Promise.all([closeServer(primary.server), closeServer(capture.server)]);
    }
  });

  it("gates SDK and WebSocket dials through the same single gate BEFORE resolving credentials", async () => {
    let secretReads = 0;
    const resolveSecret = () => {
      secretReads += 1;
      return "ws-or-sdk-secret";
    };

    // 1. SDK dial gate refuses plain-HTTP remote & moved boundEndpoint before reading secret
    await assert.rejects(
      () =>
        authorizeSecretDial({
          url: "http://remote-model.example.com/v1",
          boundEndpoint: "http://remote-model.example.com/v1",
          resolveSecret,
        }),
      (err: unknown) =>
        err instanceof SecretTransportError &&
        err.code === "ENDPOINT_REFUSED" &&
        /https/i.test(err.message),
    );
    await assert.rejects(
      () =>
        authorizeSecretDial({
          url: "https://other.example.com/v1",
          boundEndpoint: "https://api.openai.com/v1",
          resolveSecret,
        }),
      (err: unknown) =>
        err instanceof SecretTransportError &&
        err.code === "ENDPOINT_REFUSED" &&
        /different endpoint/i.test(err.message),
    );

    // 2. WebSocket dial gate refuses plain-HTTP remote, moved boundEndpoint, and smuggled paths
    await assert.rejects(
      () =>
        buildSecretWebSocketDial({
          baseUrl: "http://remote-hermes.example.com:8642",
          pathname: "/api/ws",
          boundEndpoint: "http://remote-hermes.example.com:8642",
          subprotocols: ["hermes-gateway-v1"],
          resolveSecret,
          credentialMode: { kind: "query-param", name: "token" },
        }),
      (err: unknown) =>
        err instanceof SecretTransportError &&
        err.code === "ENDPOINT_REFUSED" &&
        /https/i.test(err.message),
    );
    for (const smuggled of ["//evil.example/ws", "@evil.example/ws", "wss://evil.example/ws"]) {
      await assert.rejects(
        () =>
          buildSecretWebSocketDial({
            baseUrl: "https://hermes.example.com",
            pathname: smuggled,
            boundEndpoint: "https://hermes.example.com",
            subprotocols: ["hermes-gateway-v1"],
            resolveSecret,
            credentialMode: { kind: "query-param", name: "token" },
          }),
        (err: unknown) =>
          err instanceof SecretTransportError && err.code === "ORIGIN_MISMATCH",
      );
    }

    assert.equal(secretReads, 0, "refused SDK/WS dials must NEVER resolve the secret");

    // 3. Allowed dials resolve the secret and produce branded wss:// / ws:// / https:// URLs
    const sdkOk = await authorizeSecretDial({
      url: "https://api.openai.com/v1",
      boundEndpoint: "https://api.openai.com/v1/",
      resolveSecret,
    });
    assert.equal(sdkOk.url.origin, "https://api.openai.com");
    assert.equal(sdkOk.secret, "ws-or-sdk-secret");

    const wsToken = await buildSecretWebSocketDial({
      baseUrl: "https://hermes.example.com/sub",
      pathname: "/api/ws",
      boundEndpoint: "https://hermes.example.com/sub",
      subprotocols: ["hermes-gateway-v1"],
      resolveSecret,
      credentialMode: { kind: "query-param", name: "token" },
    });
    assert.equal(wsToken.url.protocol, "wss:");
    assert.equal(wsToken.url.pathname, "/sub/api/ws");
    assert.equal(wsToken.url.searchParams.get("token"), "ws-or-sdk-secret");
    assert.deepEqual(wsToken.subprotocols, ["hermes-gateway-v1"]);

    const wsTicket = await buildSecretWebSocketDial({
      baseUrl: "http://127.0.0.1:8642",
      pathname: "/api/ws",
      boundEndpoint: "http://127.0.0.1:8642",
      subprotocols: ["hermes-gateway-v1"],
      resolveSecret: () => "tk-123",
      credentialMode: { kind: "subprotocol-prefix", prefix: "hermes-gateway-ticket." },
    });
    assert.equal(wsTicket.url.href, "ws://127.0.0.1:8642/api/ws");
    assert.deepEqual(wsTicket.subprotocols, [
      "hermes-gateway-v1",
      "hermes-gateway-ticket.tk-123",
    ]);

    assert.match(secretEndpointRefusal("http://remote.example.com") ?? "", /https/i);
    assert.equal(secretEndpointRefusal("https://remote.example.com"), null);

    record("single_dial_gate_http_ws_and_sdk");
  });

  it("enforces the structural boundary: no raw credentialed fetch(), unchecked WebSocket, or hand-rolled transport checks outside secret-transport.ts", () => {
    // Allowlist for non-secret public fetches (e.g. unauthenticated GitHub release
    // download in updater.ts, unauthenticated localhost /health ping in companion.ts).
    const ALLOW_UNAUTH_FETCH = new Set([
      "secret-transport.ts",
      "updater.ts",
      "companion.ts",
    ]);
    // Only secret-transport.ts (the gate itself) and main.ts (Settings form
    // pre-save validation) may import endpointRefusal/storedKeyRefusal directly.
    const ALLOW_DIRECT_ENDPOINT_REFUSAL = new Set([
      "secret-transport.ts",
      "main.ts",
    ]);
    const violations: string[] = [];
    for (const file of walkTsFiles(ELECTRON_DIR)) {
      const rel = path.relative(ELECTRON_DIR, file).replace(/\\/g, "/");
      const src = fs.readFileSync(file, "utf8");

      // Check 1: raw fetch()
      const matches = [...src.matchAll(/\bfetch\s*\(/g)];
      if (matches.length > 0 && rel !== "secret-transport.ts") {
        if (!ALLOW_UNAUTH_FETCH.has(rel)) {
          violations.push(`${rel}: raw fetch() outside secret-transport.ts`);
        } else {
          // Even in allowlisted files, NO raw fetch() call may sit next to an auth header!
          for (const m of matches) {
            const idx = m.index ?? 0;
            const snippet = src.slice(Math.max(0, idx - 240), Math.min(src.length, idx + 240));
            if (/Authorization|X-Hermes-Session-Token|X-Hermes-Gateway-Ticket|RUN_TOKEN_HEADER/i.test(snippet)) {
              violations.push(`${rel}: credentialed raw fetch() near offset ${idx}`);
            }
          }
        }
      }

      // Check 2: WebSocket construction must stay in hermes-gateway-ws.ts (branded AllowedDialUrl)
      if (/\bnew\s+WebSocket\s*\(/.test(src) && rel !== "hermes-gateway-ws.ts") {
        violations.push(`${rel}: raw new WebSocket() outside hermes-gateway-ws.ts`);
      }

      // Check 3: transports must use secret-transport.ts, not hand-rolled endpointRefusal/storedKeyRefusal
      if (
        !ALLOW_DIRECT_ENDPOINT_REFUSAL.has(rel) &&
        /\b(?:endpointRefusal|storedKeyRefusal)\s*\(/.test(src)
      ) {
        violations.push(`${rel}: direct endpointRefusal/storedKeyRefusal bypasses secret-transport.ts`);
      }

      // Check 4: production inputs must not carry endpointOverride/fetchImpl test seam fields
      if (rel !== "secret-transport.ts" && rel !== "e2e-overrides.ts") {
        if (/\bendpointOverride\b/.test(src)) {
          violations.push(`${rel}: endpointOverride seam field belongs in e2e-overrides.ts`);
        }
        if (/\bfetchImpl\s*\?\s*:/.test(src)) {
          violations.push(`${rel}: fetchImpl seam field on input type belongs in e2e-overrides.ts`);
        }
      }
    }
    assert.deepEqual(
      violations,
      [],
      `Credential transport boundary violations:\n  ${violations.join("\n  ")}`,
    );

    record("structural_single_dial_gate_boundary");

    fs.mkdirSync(path.dirname(ARTIFACT), { recursive: true });
    fs.writeFileSync(
      ARTIFACT,
      `${JSON.stringify(
        {
          suite: "secret-transport-e2e",
          pass: true,
          checks,
        },
        null,
        2,
      )}\n`,
    );
  });
});
