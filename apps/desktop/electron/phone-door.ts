/**
 * The phone door: a small HTTP surface for one phone, one vault, one pinned
 * metric, a draft queue, the operator's live work, and a chat the studio
 * relays to the companion.
 *
 * Why this is not MCP and not the pairing doors: the companion's doors speak
 * tools and grants to agents. The phone is the operator. It may queue a draft,
 * read one number, read the live work, answer a pending decision, and send a
 * chat. It may not read a ledger row, and it may never post a transaction.
 * Chat is a callback the desktop fills in; this file never opens the
 * companion's port and never holds its token.
 *
 * The door binds loopback only. TLS, the tailnet, and the certificate are the
 * operator's tunnel; this process refuses to pretend it can serve the internet.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import {
  PHONE_API_PREFIX,
  PHONE_APP_PREFIX,
  PHONE_CHAT_MAX_TEXT,
  PHONE_COOKIE_NAME,
  PHONE_DRAFT_MAX_TEXT,
  PHONE_HOST,
  PHONE_PENDING_CAP,
  PHONE_PORT,
  addPhoneDevice,
  decisionTooLongToApprove,
  isClientId,
  isIsoDate,
  listPhoneDrafts,
  phoneMetric,
  queuePhoneDraft,
  readDecision,
  readPhoneDevices,
  readPhoneSettings,
  readPhoneStudio,
  removePhoneDevice,
  resolveDecision,
  touchPhoneDevice,
  withdrawPhoneDraft,
  type PhoneChatMessage,
  type PhoneDevice,
  type PhoneDraft,
  type PhoneState,
  type Result,
} from "@lifequest/vault-core";
import {
  clearedDeviceCookie,
  cookieMatches,
  cookieValue,
  createPairingCodes,
  deviceCookie,
  newDeviceToken,
} from "./phone-pairing.ts";
import type { PhoneMachineDevices } from "./phone-machine.ts";

const MAX_BODY_BYTES = 64 * 1024;

/**
 * The door's own bounds, the same shape the MCP doors carry.
 *
 * The timeouts and the connection cap keep a stalled body or a socket herd on
 * the operator's tunnel from pinning this process. The request window is a
 * runaway-loop guard, sized well above a bulk import through the door.
 */
const HEADERS_TIMEOUT_MS = 15_000;
const REQUEST_TIMEOUT_MS = 30_000;
const KEEP_ALIVE_TIMEOUT_MS = 5_000;
const MAX_REQUESTS_PER_SOCKET = 1_000;
const MAX_CONNECTIONS = 64;
/** API calls per peer per minute. A phone uses a few; 100 queued drafts fit. */
const API_WINDOW_MS = 60_000;
const API_MAX_PER_WINDOW = 600;

export type PhoneChatSendResult =
  | { ok: true; reply: string }
  | { ok: false; error: string; status?: number; code?: string };

export type PhoneChatHandler = {
  send(input: { clientId: string; text: string }): Promise<PhoneChatSendResult>;
  history(): Promise<
    { ok: true; messages: PhoneChatMessage[] } | { ok: false; error: string }
  >;
};
const CSP =
  "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; " +
  "connect-src 'self'; manifest-src 'self'; worker-src 'self'; " +
  "frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".ico": "image/x-icon",
  ".map": "application/json; charset=utf-8",
};

export type PhoneDoorOptions = {
  root: string;
  vaultName: string | (() => string);
  staticDir: string;
  port?: number;
  host?: string;
  /** The https origin the operator will reach this door on; CSRF compares it. */
  publicOrigin: string;
  pairingTtlMs?: number;
  /**
   * This machine's half of every device credential. A cookie authorises a
   * request only when it matches a vault row AND a record here, so a vault
   * written by something else cannot mint itself a phone.
   */
  machine: PhoneMachineDevices;
  /** Called when a draft arrives or is withdrawn, so the desktop can refresh. */
  onQueueChanged?: () => void;
  /**
   * The studio's companion, reached only from this process.
   * Absent in a rig that is proving the door without a companion.
   */
  chat?: PhoneChatHandler;
  /**
   * Answer a decision through the studio's own queue, so the desktop inbox
   * updates. A rig without it writes the vault directly.
   */
  onDecision?: (
    id: string,
    resolution: "approved" | "rejected",
  ) => Promise<Result<{ id: string; status: string }>>;
};

export type PhoneDoor = {
  port: number;
  url: string;
  mintPairingCode(): Result<{ code: string; expiresAt: string }>;
  cancelPairingCode(): void;
  revokeDevice(id: string): Promise<Result<{ removed: boolean }>>;
  close(): Promise<void>;
};

type JsonBody = { ok: true; value: unknown } | { ok: false; error: "malformed" | "too_large" };

async function readJsonBody(req: IncomingMessage): Promise<JsonBody> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buf = chunk as Buffer;
    size += buf.length;
    if (size > MAX_BODY_BYTES) return { ok: false, error: "too_large" };
    chunks.push(buf);
  }
  try {
    return { ok: true, value: JSON.parse(Buffer.concat(chunks).toString("utf8")) };
  } catch {
    return { ok: false, error: "malformed" };
  }
}

function sendJson(
  res: ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): void {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    ...headers,
  });
  res.end(text);
}

function sendEmpty(res: ServerResponse, status: number): void {
  res.writeHead(status, { "Cache-Control": "no-store" });
  res.end();
}

function redirect(res: ServerResponse, location: string): void {
  res.writeHead(302, { Location: location, "Cache-Control": "no-store" });
  res.end();
}

function publicDraft(draft: PhoneDraft) {
  return {
    clientId: draft.clientId,
    text: draft.text,
    captureDate: draft.captureDate,
    captureDateClamped: draft.captureDateClamped,
    capturedAt: draft.capturedAt,
    receivedAt: draft.receivedAt,
    status: draft.status,
    rowId: draft.rowId,
    receipt: draft.receipt,
    resolvedAt: draft.resolvedAt,
  };
}

function normalizeOrigin(origin: string): string {
  return origin.trim().replace(/\/+$/, "");
}

export async function createPhoneDoor(
  options: PhoneDoorOptions,
): Promise<Result<PhoneDoor>> {
  const host = options.host ?? PHONE_HOST;
  const staticRoot = path.resolve(options.staticDir);
  const publicOrigin = normalizeOrigin(options.publicOrigin);
  const setVaultName = () =>
    typeof options.vaultName === "function" ? options.vaultName() : options.vaultName;
  const pairing = createPairingCodes({ ttlMs: options.pairingTtlMs });
  let boundPort = options.port ?? PHONE_PORT;

  const originAllowed = (req: IncomingMessage): boolean => {
    const origin = req.headers.origin;
    return publicOrigin.length > 0 && typeof origin === "string" && origin === publicOrigin;
  };

  const isJson = (req: IncomingMessage): boolean =>
    typeof req.headers["content-type"] === "string" &&
    req.headers["content-type"].split(";")[0]!.trim().toLowerCase() === "application/json";

  // Per-peer windows for the API. Static assets are exempt: a first visit to
  // the shell is a dozen files and would otherwise spend the budget.
  const windows = new Map<string, { startedAt: number; count: number }>();
  const apiAllowed = (req: IncomingMessage): boolean => {
    const key = req.socket.remoteAddress ?? "local";
    const now = Date.now();
    const window = windows.get(key);
    if (!window || now - window.startedAt >= API_WINDOW_MS) {
      if (windows.size > 64) {
        for (const [peer, entry] of windows) {
          if (now - entry.startedAt >= API_WINDOW_MS) windows.delete(peer);
        }
      }
      windows.set(key, { startedAt: now, count: 1 });
      return true;
    }
    window.count += 1;
    return window.count <= API_MAX_PER_WINDOW;
  };

  async function authenticate(
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<PhoneDevice | null> {
    const value = cookieValue(req.headers.cookie, PHONE_COOKIE_NAME);
    if (!value) {
      sendJson(res, 401, { error: "unauthorized" });
      return null;
    }
    const devices = await readPhoneDevices(options.root);
    if (!devices.ok) {
      sendJson(res, 500, { error: "internal" });
      return null;
    }
    const device = devices.value.find((row) => cookieMatches(value, row));
    // The vault row says which phones exist; this machine's record says which
    // of them are actually phones. A row written by anything other than a
    // pairing on this machine presents a hash its author chose, and stops here.
    if (!device || !(await options.machine.holds(device.id, device.tokenHash))) {
      sendJson(res, 401, { error: "unauthorized" });
      return null;
    }
    await touchPhoneDevice(options.root, device.id);
    return device;
  }

  async function hello(res: ServerResponse): Promise<void> {
    sendJson(res, 200, {
      apiVersion: 1,
      vaultName: setVaultName(),
      serverTime: new Date().toISOString(),
    });
  }

  async function pair(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const body = await readJsonBody(req);
    if (!body.ok) {
      sendJson(res, body.error === "too_large" ? 413 : 400, { error: "malformed" });
      return;
    }
    const raw = body.value as { code?: unknown; deviceName?: unknown };
    const code = typeof raw?.code === "string" ? raw.code.trim().toUpperCase() : "";
    const name = typeof raw?.deviceName === "string" ? raw.deviceName : "Phone";
    const verdict = pairing.verify(code);
    if (verdict === "locked") {
      sendJson(res, 429, { error: "rate_limited" });
      return;
    }
    if (verdict !== "ok") {
      sendJson(res, 401, { error: "bad_code" });
      return;
    }
    const deviceId = randomUUID();
    const token = newDeviceToken(deviceId);
    const added = await addPhoneDevice(options.root, {
      id: deviceId,
      name,
      tokenHash: token.tokenHash,
    });
    if (!added.ok) {
      sendJson(res, added.error.startsWith("too_many_devices") ? 409 : 500, {
        error: added.error.startsWith("too_many_devices") ? "too_many_devices" : "internal",
      });
      return;
    }
    // Without the machine record the vault row is a list entry and nothing
    // more, so a failed write here must undo the pairing rather than hand out
    // a cookie that will never work.
    try {
      await options.machine.remember(added.value.id, token.tokenHash);
    } catch {
      await removePhoneDevice(options.root, added.value.id);
      sendJson(res, 500, { error: "internal" });
      return;
    }
    sendJson(
      res,
      200,
      {
        deviceId: added.value.id,
        deviceName: added.value.name,
        vaultName: setVaultName(),
        serverTime: new Date().toISOString(),
      },
      { "Set-Cookie": deviceCookie(token.cookieValue) },
    );
  }

  async function state(res: ServerResponse, device: PhoneDevice): Promise<void> {
    const settings = await readPhoneSettings(options.root);
    const metricId = settings.ok ? settings.value.metric : null;
    const metricRes = await phoneMetric(options.root, metricId);
    const pending = await listPhoneDrafts(options.root, {
      deviceId: device.id,
      status: "pending",
    });
    const all = await listPhoneDrafts(options.root, { deviceId: device.id });
    const resolved = all.ok
      ? all.value.drafts
          .filter((draft) => draft.status !== "pending")
          .sort((a, b) => (b.resolvedAt ?? "").localeCompare(a.resolvedAt ?? ""))
          .slice(0, 50)
          .map((draft) => ({
            clientId: draft.clientId,
            status: draft.status as "posted" | "dismissed",
            resolvedAt: draft.resolvedAt ?? "",
            receipt: draft.receipt,
          }))
      : [];
    const body: PhoneState = {
      apiVersion: 1,
      vaultName: setVaultName(),
      serverTime: new Date().toISOString(),
      device: { id: device.id, name: device.name },
      metric: metricRes.ok ? metricRes.value : null,
      metricUnavailable: metricRes.ok ? null : metricRes.error,
      pending: pending.ok
        ? pending.value.drafts.map((draft) => ({
            clientId: draft.clientId,
            text: draft.text,
            captureDate: draft.captureDate,
            capturedAt: draft.capturedAt,
            receivedAt: draft.receivedAt,
          }))
        : [],
      resolved,
      limits: { pending: PHONE_PENDING_CAP, text: PHONE_DRAFT_MAX_TEXT },
    };
    sendJson(res, 200, body);
  }

  async function queue(req: IncomingMessage, res: ServerResponse, device: PhoneDevice): Promise<void> {
    const body = await readJsonBody(req);
    if (!body.ok) {
      sendJson(res, body.error === "too_large" ? 413 : 400, { error: "malformed" });
      return;
    }
    const raw = body.value as {
      clientId?: unknown;
      text?: unknown;
      captureDate?: unknown;
      capturedAt?: unknown;
    };
    if (
      typeof raw?.clientId !== "string" ||
      !isClientId(raw.clientId) ||
      typeof raw.text !== "string" ||
      raw.text.trim().length === 0 ||
      raw.text.length > PHONE_DRAFT_MAX_TEXT ||
      typeof raw.captureDate !== "string" ||
      !isIsoDate(raw.captureDate)
    ) {
      sendJson(res, 400, { error: "malformed" });
      return;
    }
    const capturedAt =
      typeof raw.capturedAt === "string" ? raw.capturedAt : new Date().toISOString();
    const queued = await queuePhoneDraft(
      options.root,
      {
        clientId: raw.clientId,
        deviceId: device.id,
        deviceName: device.name,
        text: raw.text,
        captureDate: raw.captureDate,
        capturedAt,
      },
      new Date().toISOString(),
    );
    if (!queued.ok) {
      sendJson(res, /full/i.test(queued.error) ? 409 : 400, {
        error: /full/i.test(queued.error) ? "queue_full" : "malformed",
        message: queued.error,
      });
      return;
    }
    if (queued.value.created) options.onQueueChanged?.();
    if (queued.value.draft.status !== "pending") {
      sendJson(res, 409, {
        error: "already_resolved",
        status: queued.value.draft.status,
        rowId: queued.value.draft.rowId,
        receipt: queued.value.draft.receipt,
      });
      return;
    }
    sendJson(res, queued.value.created ? 201 : 200, {
      draft: publicDraft(queued.value.draft),
    });
  }

  async function withdraw(
    res: ServerResponse,
    device: PhoneDevice,
    clientId: string,
  ): Promise<void> {
    const withdrawn = await withdrawPhoneDraft(options.root, clientId, device.id);
    if (!withdrawn.ok) {
      const resolved = /^already_resolved:(posted|dismissed)$/.exec(withdrawn.error);
      if (resolved) {
        sendJson(res, 409, {
          error: "already_resolved",
          status: resolved[1],
        });
      } else {
        sendJson(res, 404, { error: "not_found" });
      }
      return;
    }
    options.onQueueChanged?.();
    sendJson(res, 200, { draft: publicDraft(withdrawn.value.draft) });
  }

  async function studio(res: ServerResponse): Promise<void> {
    sendJson(res, 200, await readPhoneStudio(options.root));
  }

  async function answerDecision(
    req: IncomingMessage,
    res: ServerResponse,
    id: string,
  ): Promise<void> {
    if (!isClientId(id)) {
      sendJson(res, 400, { error: "malformed" });
      return;
    }
    const body = await readJsonBody(req);
    if (!body.ok) {
      sendJson(res, body.error === "too_large" ? 413 : 400, { error: "malformed" });
      return;
    }
    const resolution = (body.value as { resolution?: unknown })?.resolution;
    if (resolution !== "approved" && resolution !== "rejected") {
      sendJson(res, 400, { error: "malformed" });
      return;
    }
    // The phone shows a decision's body in full or not at all. Approving a
    // body longer than the phone can display would write content the operator
    // never saw, so that answer belongs in the studio.
    if (resolution === "approved") {
      const row = await readDecision(options.root, id);
      if (row.ok && decisionTooLongToApprove(row.value.proposedBodyMarkdown)) {
        sendJson(res, 409, {
          error: "decision_too_long",
          message: "This decision is longer than the phone shows. Answer it in the studio.",
        });
        return;
      }
    }
    const answered = options.onDecision
      ? await options.onDecision(id, resolution)
      : await resolveDecision(options.root, id, resolution);
    if (!answered.ok) {
      const missing = answered.error.startsWith("Decision not found");
      const settled = answered.error.startsWith("Decision is already");
      sendJson(res, missing ? 404 : settled ? 409 : 400, {
        error: missing ? "not_found" : settled ? "already_resolved" : "malformed",
        message: answered.error,
      });
      return;
    }
    options.onQueueChanged?.();
    sendJson(res, 200, { id: answered.value.id, status: answered.value.status });
  }

  async function chatHistory(res: ServerResponse): Promise<void> {
    if (!options.chat) {
      sendJson(res, 503, {
        error: "companion_unavailable",
        message: "The companion answers through the studio, and it is not on this door.",
      });
      return;
    }
    const history = await options.chat.history();
    if (!history.ok) {
      sendJson(res, 503, { error: "companion_unavailable", message: history.error });
      return;
    }
    sendJson(res, 200, { messages: history.messages });
  }

  async function chatSend(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!options.chat) {
      sendJson(res, 503, {
        error: "companion_unavailable",
        message: "The companion answers through the studio, and it is not on this door.",
      });
      return;
    }
    const body = await readJsonBody(req);
    if (!body.ok) {
      sendJson(res, body.error === "too_large" ? 413 : 400, { error: "malformed" });
      return;
    }
    const raw = body.value as { clientId?: unknown; text?: unknown };
    if (
      typeof raw?.clientId !== "string" ||
      !isClientId(raw.clientId) ||
      typeof raw.text !== "string" ||
      raw.text.trim().length === 0 ||
      raw.text.length > PHONE_CHAT_MAX_TEXT
    ) {
      sendJson(res, 400, { error: "malformed" });
      return;
    }
    const sent = await options.chat.send({ clientId: raw.clientId, text: raw.text.trim() });
    if (!sent.ok) {
      sendJson(res, sent.status ?? 503, {
        error: sent.code ?? "companion_unavailable",
        message: sent.error,
      });
      return;
    }
    sendJson(res, 200, { reply: sent.reply });
  }

  async function unpair(res: ServerResponse, device: PhoneDevice): Promise<void> {
    await options.machine.forget(device.id).catch(() => undefined);
    await removePhoneDevice(options.root, device.id);
    sendJson(
      res,
      200,
      { unpaired: true },
      { "Set-Cookie": clearedDeviceCookie() },
    );
  }

  async function serveApi(
    req: IncomingMessage,
    res: ServerResponse,
    pathname: string,
  ): Promise<void> {
    const method = req.method ?? "GET";
    if (!apiAllowed(req)) {
      sendJson(res, 429, { error: "rate_limited" }, { "Retry-After": "60" });
      return;
    }
    const route = pathname.slice(PHONE_API_PREFIX.length);
    if (method === "OPTIONS") {
      sendJson(res, 405, { error: "method_not_allowed" });
      return;
    }
    if (method === "GET" && route === "/hello") {
      await hello(res);
      return;
    }
    if (method === "POST") {
      if (!originAllowed(req)) {
        sendJson(res, 403, { error: "forbidden" });
        return;
      }
      if (!isJson(req)) {
        sendJson(res, 415, { error: "unsupported_media_type" });
        return;
      }
      if (route === "/pair") {
        await pair(req, res);
        return;
      }
    }
    if (method !== "GET" && method !== "POST") {
      sendJson(res, 405, { error: "method_not_allowed" });
      return;
    }
    const device = await authenticate(req, res);
    if (!device) return;
    if (method === "GET" && route === "/state") {
      await state(res, device);
      return;
    }
    if (method === "GET" && route === "/studio") {
      await studio(res);
      return;
    }
    if (method === "GET" && route === "/chat") {
      await chatHistory(res);
      return;
    }
    if (method === "POST" && route === "/chat") {
      await chatSend(req, res);
      return;
    }
    const decisionMatch = /^\/decisions\/([^/]+)\/resolve$/.exec(route);
    if (method === "POST" && decisionMatch) {
      let id: string;
      try {
        id = decodeURIComponent(decisionMatch[1]!);
      } catch {
        sendJson(res, 400, { error: "malformed" });
        return;
      }
      await answerDecision(req, res, id);
      return;
    }
    if (method === "POST" && route === "/drafts") {
      await queue(req, res, device);
      return;
    }
    const withdrawMatch = /^\/drafts\/([^/]+)\/withdraw$/.exec(route);
    if (method === "POST" && withdrawMatch) {
      let clientId: string;
      try {
        clientId = decodeURIComponent(withdrawMatch[1]!);
      } catch {
        sendJson(res, 400, { error: "malformed" });
        return;
      }
      await withdraw(res, device, clientId);
      return;
    }
    if (method === "POST" && route === "/unpair") {
      await unpair(res, device);
      return;
    }
    sendJson(res, 404, { error: "not_found" });
  }

  async function serveStatic(
    req: IncomingMessage,
    res: ServerResponse,
    pathname: string,
  ): Promise<void> {
    const method = req.method ?? "GET";
    if (method !== "GET" && method !== "HEAD") {
      sendEmpty(res, 405);
      return;
    }
    const rel = pathname.slice(PHONE_APP_PREFIX.length) || "index.html";
    const file = path.resolve(staticRoot, rel);
    if (file !== staticRoot && !file.startsWith(staticRoot + path.sep)) {
      sendJson(res, 404, { error: "not_found" });
      return;
    }
    let stat;
    try {
      stat = await fs.stat(file);
    } catch {
      sendJson(res, 404, { error: "not_found" });
      return;
    }
    if (!stat.isFile()) {
      sendJson(res, 404, { error: "not_found" });
      return;
    }
    const ext = path.extname(file).toLowerCase();
    const cache =
      rel === "index.html" || rel === "sw.js"
        ? "no-store"
        : rel.startsWith("assets/")
          ? "public, max-age=31536000, immutable"
          : "public, max-age=3600";
    res.writeHead(200, {
      "Content-Type": MIME[ext] ?? "application/octet-stream",
      "Content-Length": String(stat.size),
      "Cache-Control": cache,
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      ...(ext === ".html" ? { "Content-Security-Policy": CSP } : {}),
    });
    if (method === "HEAD") {
      res.end();
      return;
    }
    res.end(await fs.readFile(file));
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    try {
      let pathname: string;
      try {
        pathname = decodeURIComponent(new URL(req.url ?? "/", "http://127.0.0.1").pathname);
      } catch {
        sendJson(res, 400, { error: "malformed" });
        return;
      }
      if (pathname === "/" || pathname === PHONE_APP_PREFIX.slice(0, -1)) {
        redirect(res, PHONE_APP_PREFIX);
        return;
      }
      if (pathname.startsWith(PHONE_APP_PREFIX)) {
        await serveStatic(req, res, pathname);
        return;
      }
      if (pathname === PHONE_API_PREFIX || pathname.startsWith(`${PHONE_API_PREFIX}/`)) {
        await serveApi(req, res, pathname);
        return;
      }
      sendJson(res, 404, { error: "not_found" });
    } catch (error) {
      console.error("[phone-door]", error instanceof Error ? error.message : error);
      if (!res.headersSent) sendJson(res, 500, { error: "internal" });
      else res.end();
    }
  }

  const server = createServer((req, res) => {
    void handle(req, res);
  });
  server.headersTimeout = HEADERS_TIMEOUT_MS;
  server.requestTimeout = REQUEST_TIMEOUT_MS;
  server.keepAliveTimeout = KEEP_ALIVE_TIMEOUT_MS;
  server.maxRequestsPerSocket = MAX_REQUESTS_PER_SOCKET;
  server.maxConnections = MAX_CONNECTIONS;

  const listened = await new Promise<Result<number>>((resolve) => {
    const onError = (error: NodeJS.ErrnoException) => {
      resolve({
        ok: false,
        error:
          error.code === "EADDRINUSE"
            ? `Port ${boundPort} is already in use`
            : `The phone door could not bind: ${error.message}`,
      });
    };
    server.once("error", onError);
    server.listen(boundPort, host, () => {
      server.off("error", onError);
      const address = server.address();
      resolve({
        ok: true,
        value: typeof address === "object" && address !== null ? address.port : boundPort,
      });
    });
  });
  if (!listened.ok) return listened;
  boundPort = listened.value;

  return {
    ok: true,
    value: {
      port: boundPort,
      url: `http://${host}:${boundPort}`,
      mintPairingCode: () => pairing.mint(),
      cancelPairingCode: () => pairing.cancel(),
      revokeDevice: async (id: string) => {
        await options.machine.forget(id).catch(() => undefined);
        return removePhoneDevice(options.root, id);
      },
      close: () =>
        new Promise<void>((resolve) => {
          server.closeAllConnections?.();
          server.close(() => resolve());
        }),
    },
  };
}
