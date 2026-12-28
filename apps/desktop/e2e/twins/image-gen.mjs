/**
 * A digital twin of an OpenAI-compatible image generation endpoint.
 *
 * WHY THIS FILE EXISTS
 *
 * The Vision board's AI image generation (`electron/vision-image-gen.ts`)
 * reaches a real provider on the operator's endpoint, so no rig can prove a
 * generation, a URL download or a byte-sniff refusal without a live key and a
 * live account. This server answers the routes the module calls, in-process,
 * on loopback:
 *
 *   POST /v1/images/generations   → { data: [{ b64_json | url, revised_prompt }] }
 *   GET  /images/<file>.png       → the PNG bytes (for the `url` mode)
 *
 * Modes (`startImageGenTwin({ mode })`, or `twin.setMode({ mode })` between
 * calls):
 *
 *   b64_json   a real 1×1 PNG, base64-encoded, with a `revised_prompt`
 *   url        `data[0].url` pointing at this twin's `/images/<file>.png`
 *   bad-bytes  HTML disguised as base64 PNG, to prove the byte sniff refuses
 *   status     an API error (default 401), to prove the failure is reported
 *
 * Every request is recorded — method, path, Authorization header, parsed body
 * and the status answered — so a test asserts the exchange rather than the
 * module's own opinion of it. In particular a `GET /images/...` with a non-null
 * Authorization header is a leaked key, and a refused area is a request log
 * that stayed empty.
 *
 * Usage:
 *
 *   const twin = await startImageGenTwin({ mode: "b64_json" });
 *   twin.url // http://127.0.0.1:<port>/v1 — register via setVisionImageE2eOverride()
 *   twin.requests // what arrived: [{ method, path, authorization, body, status }]
 *   await twin.close();
 */
import http from "node:http";

/** A real 1×1 transparent PNG — the bytes a generation answers with. */
export const TWIN_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

/** HTML masquerading as a picture, to prove the byte sniff refuses it. */
export const TWIN_BAD_BASE64 = Buffer.from(
  "<!doctype html><html><body><script>alert(1)</script></body></html>",
  "utf8",
).toString("base64");

const PNG_BYTES = Buffer.from(TWIN_PNG_BASE64, "base64");

function json(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json",
    "content-length": Buffer.byteLength(payload),
  });
  res.end(payload);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      if (!raw) return resolve(null);
      try {
        resolve(JSON.parse(raw));
      } catch (error) {
        reject(error);
      }
    });
    req.on("error", reject);
  });
}

/**
 * Start the twin on an ephemeral 127.0.0.1 port.
 *
 * `mode` defaults to `b64_json`; `status` is the HTTP status answered in
 * `status` mode (default 401); `revisedPrompt` is what `revised_prompt`
 * carries; `fileName` names the image URL in `url` mode.
 */
export async function startImageGenTwin(seed = {}) {
  const state = {
    mode: seed.mode ?? "b64_json",
    status: seed.status ?? 401,
    revisedPrompt:
      seed.revisedPrompt === undefined
        ? "A calm sunrise over the sea, painted in soft morning light."
        : seed.revisedPrompt,
    fileName: seed.fileName ?? "twin-image.png",
  };
  /** Every request in order: what was dialled and what it carried. */
  const requests = [];

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const entry = {
      method: req.method,
      path: url.pathname,
      authorization: req.headers.authorization ?? null,
      body: null,
      status: 0,
    };
    requests.push(entry);

    // ── POST /v1/images/generations ────────────────────────────────────────
    if (req.method === "POST" && url.pathname === "/v1/images/generations") {
      try {
        entry.body = await readBody(req);
      } catch {
        entry.status = 400;
        json(res, 400, { error: { message: "body is not JSON" } });
        return;
      }
      if (state.mode === "status") {
        entry.status = state.status;
        json(res, state.status, {
          error: { message: `twin refused with status ${state.status}` },
        });
        return;
      }
      if (state.mode === "bad-bytes") {
        entry.status = 200;
        json(res, 200, {
          data: [{ b64_json: TWIN_BAD_BASE64, revised_prompt: state.revisedPrompt }],
        });
        return;
      }
      if (state.mode === "url") {
        entry.status = 200;
        json(res, 200, {
          data: [
            {
              url: `http://${req.headers.host ?? `127.0.0.1`}/images/${state.fileName}`,
              revised_prompt: state.revisedPrompt,
            },
          ],
        });
        return;
      }
      // b64_json: the default — a real valid PNG.
      entry.status = 200;
      json(res, 200, {
        data: [{ b64_json: TWIN_PNG_BASE64, revised_prompt: state.revisedPrompt }],
      });
      return;
    }

    // ── GET /images/<file> — the URL mode's picture bytes ──────────────────
    if (req.method === "GET" && url.pathname === `/images/${state.fileName}`) {
      entry.status = 200;
      res.writeHead(200, {
        "content-type": "image/png",
        "content-length": PNG_BYTES.length,
      });
      res.end(PNG_BYTES);
      return;
    }

    // Anything else is a call the twin does not mirror: recorded, refused.
    entry.status = 404;
    json(res, 404, {
      error: { message: `not mirrored: ${entry.method} ${entry.path}` },
    });
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });

  const { port } = server.address();
  const origin = `http://127.0.0.1:${port}`;
  return {
    /** The OpenAI-compatible base URL (`.../v1`) for `setVisionImageE2eOverride`. */
    url: `${origin}/v1`,
    baseUrl: origin,
    port,
    state,
    requests,
    /** The routes the module dialled, in order, as `METHOD path`. */
    routes() {
      return requests.map((request) => `${request.method} ${request.path}`);
    },
    /** Change the mode/status for the next call. */
    setMode(next = {}) {
      Object.assign(state, next);
    },
    close() {
      return new Promise((resolve) => server.close(resolve));
    },
    /** The 1×1 PNG the twin serves, for byte comparisons. */
    pngBytes: PNG_BYTES,
  };
}
