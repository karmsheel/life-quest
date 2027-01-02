/**
 * The phone door: a small HTTP surface for paired phones (both the bundled PWA
 * fallback and the native Expo mobile app).
 *
 * Why this is not MCP and not the pairing doors: the companion's doors speak
 * tools and grants to agents. The phone is the operator. It may queue a draft,
 * read one metric, read the live work, answer a pending decision, list/continue
 * open companion chats (written to the shared session journal), capture and
 * triage Notebox items (including up to 25 MB audio/file uploads), and work the
 * Today & this week board. It may not read ledger rows, open a document editor
 * or Blueprints, or post a transaction directly.
 *
 * Dual-mode auth:
 *  - Bundled PWA: `HttpOnly; Secure; SameSite=Strict` cookie + exact `Origin`
 *    CSRF check on every mutating request.
 *  - Native client: `Authorization: Bearer <deviceId>.<secret>` stored in OS
 *    Keychain/Keystore (exempt from browser `Origin` CSRF since browsers never
 *    auto-attach `Authorization`).
 * Both modes validate the token hash against BOTH the vault roster AND this
 * machine's `phone-machine.ts` record.
 *
 * The door binds loopback only. TLS, the tailnet, and the certificate are the
 * operator's tunnel; this process refuses to pretend it can serve the internet.
 */
import fs from "node:fs/promises";
import { createReadStream } from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import {
  PHONE_API_PREFIX,
  PHONE_API_VERSION,
  PHONE_APP_PREFIX,
  PHONE_CHAT_MAX_TEXT,
  PHONE_COOKIE_NAME,
  PHONE_DRAFT_MAX_TEXT,
  PHONE_HOST,
  PHONE_NOTEBOX_MAX_BODY,
  PHONE_PENDING_CAP,
  PHONE_PORT,
  PHONE_TASK_TITLE_MAX,
  PHONE_UPLOAD_MAX_BYTES,
  SIGNAL_PRIORITIES,
  SIGNAL_STATUSES,
  addPhoneDevice,
  applyMapCommand,
  buildPhoneNoteboxCompanionPrompt,
  buildPhoneTaskHandover,
  createSignal,
  decisionTooLongToApprove,
  deriveTaskFromSignal,
  isClientId,
  isDomainLive,
  isIsoDate,
  listPhoneDrafts,
  listSignals,
  loadMapState,
  lookupPhoneIdempotency,
  phoneMetric,
  phoneTaskVisible,
  queuePhoneDraft,
  readDecision,
  readPhoneDevices,
  readPhoneNotebox,
  readPhoneSettings,
  readPhoneStudio,
  readPhoneTaskFence,
  readPhoneToday,
  readPhoneTranscriptionMap,
  readSignalFile,
  readSignalImage,
  recordPhoneIdempotency,
  removePhoneDevice,
  resolveDecision,
  toPhoneNoteboxItem,
  togglePhonePractice,
  touchPhoneDevice,
  updateSignal,
  withVaultRead,
  withVaultWrite,
  withdrawPhoneDraft,
  type MapCommand,
  type PhoneChatMessage,
  type PhoneChatRunState,
  type PhoneChatSummary,
  type PhoneChatThread,
  type PhoneDevice,
  type PhoneDraft,
  type PhoneNoteboxItem,
  type PhoneNoteboxProcessIntent,
  type PhoneNoteboxSnapshot,
  type PhoneState,
  type PhoneTodayPractice,
  type PhoneTodaySnapshot,
  type Result,
  type SignalCreateInput,
  type SignalPriority,
  type SignalRecord,
  type SignalStatus,
  type SignalUpdatePatch,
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
import type { PhoneChatStreamEvent } from "./phone-chat.ts";
import {
  schedulePhoneAudioTranscription,
  type TranscribeAudioFn,
} from "./phone-transcription.ts";

const MAX_BODY_BYTES = 64 * 1024;
const TOUCH_THROTTLE_MS = 5 * 60_000;
const SSE_HEARTBEAT_MS = 15_000;
const SAFE_ID_RE = /^[A-Za-z0-9._:@-]{1,160}$/;

/**
 * Exact allowlist of on-device voice model filenames the phone door may serve
 * from the machine-local `voiceModelsDir` (`userData/voice-models`).
 * Never serves arbitrary paths or vault files.
 */
const VOICE_MODEL_FILE_ALLOWLIST = new Set([
  "neutts-backbone-q8_0.gguf",
  "neutts-decoder-q8_0.gguf",
  "en-es-it-pt.tzf.gz",
  "silero_vad.onnx.gz",
  "tinypar.tpar.gz",
  "SHA256SUMS",
]);

/**
 * The door's own bounds, the same shape the MCP doors carry.
 *
 * The timeouts and the connection cap keep a stalled body or a socket herd on
 * the operator's tunnel from pinning this process. Streaming SSE chat turns
 * explicitly lift the 30s request timeout on their own socket.
 */
const HEADERS_TIMEOUT_MS = 15_000;
const REQUEST_TIMEOUT_MS = 30_000;
const KEEP_ALIVE_TIMEOUT_MS = 5_000;
const MAX_REQUESTS_PER_SOCKET = 1_000;
const MAX_CONNECTIONS = 64;
const API_WINDOW_MS = 60_000;
const API_MAX_PER_WINDOW = 600;

export type PhoneChatSendResult =
  | { ok: true; reply: string; decisionIds?: string[] }
  | { ok: false; error: string; status?: number; code?: string };

export type PhoneChatHandler = {
  send(input: { clientId: string; text: string }): Promise<PhoneChatSendResult>;
  history(): Promise<
    { ok: true; messages: PhoneChatMessage[] } | { ok: false; error: string }
  >;
  /** v2 multi-chat + session journal + streaming surface. */
  listChats?: () => Promise<Result<PhoneChatSummary[]>>;
  createChat?: (
    title?: string | null,
  ) => Promise<Result<{ id: string; title: string; harness: "hermes" | "pi" }>>;
  readThread?: (sessionId: string) => Promise<Result<PhoneChatThread>>;
  sendTurn?: (
    sessionId: string,
    input: { clientId: string; text: string },
    onStream?: (event: PhoneChatStreamEvent) => void,
  ) => Promise<PhoneChatSendResult>;
  runState?: (sessionId: string, clientId: string) => PhoneChatRunState | null;
};

/** Optional vault-service serializer hooks; tests without main fall back to vault-core directly. */
export type PhoneVaultBridge = {
  runWrite<T>(fn: (root: string) => Promise<Result<T>>): Promise<Result<T>>;
  runRead<T>(fn: (root: string) => Promise<Result<T>>): Promise<Result<T>>;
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
   * This machine's half of every device credential. A token authorises a
   * request only when it matches a vault row AND a record here, so a vault
   * written by something else cannot mint itself a phone.
   */
  machine: PhoneMachineDevices;
  /** Called when a draft, decision, task, or Notebox item changes, so desktop refreshes. */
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
  /**
   * Optional serialized vault queue bridge (wired to `vault-service.ts` in the
   * app). When absent in isolated door rigs, reads/writes run directly on `root`.
   */
  vault?: PhoneVaultBridge;
  /**
   * Optional audio transcription override (used by E2E rigs against a loopback
   * digital twin, never a live account). Defaults to `transcribeAudioViaApi`.
   */
  transcribeAudio?: TranscribeAudioFn;
  /**
   * Optional machine-local directory holding on-device voice model weights
   * (e.g. `userData/voice-models`) served read-only over `/api/phone/voice-models/*`
   * to authenticated paired phones.
   */
  voiceModelsDir?: string;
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
type RawBody = { ok: true; bytes: Uint8Array } | { ok: false; error: "empty" | "too_large" };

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

async function readRawBody(req: IncomingMessage, maxBytes: number): Promise<RawBody> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buf = chunk as Buffer;
    size += buf.length;
    if (size > maxBytes) return { ok: false, error: "too_large" };
    chunks.push(buf);
  }
  if (size === 0) return { ok: false, error: "empty" };
  const merged = Buffer.concat(chunks);
  return { ok: true, bytes: new Uint8Array(merged.buffer, merged.byteOffset, merged.byteLength) };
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

function bearerToken(req: IncomingMessage): string | null {
  const raw = req.headers.authorization;
  if (typeof raw !== "string") return null;
  const match = /^Bearer\s+(\S+)$/i.exec(raw.trim());
  return match ? match[1]! : null;
}

function isSafePathId(value: string): boolean {
  return SAFE_ID_RE.test(value) && !value.includes("..");
}

function decodeSegment(raw: string): string | null {
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

export async function createPhoneDoor(
  options: PhoneDoorOptions,
): Promise<Result<PhoneDoor>> {
  const host = options.host ?? PHONE_HOST;
  const staticRoot = path.resolve(options.staticDir);
  const voiceModelsRoot = options.voiceModelsDir ? path.resolve(options.voiceModelsDir) : null;
  const voiceHashCache = new Map<string, { mtimeMs: number; size: number; sha256: string }>();
  const publicOrigin = normalizeOrigin(options.publicOrigin);
  const setVaultName = () =>
    typeof options.vaultName === "function" ? options.vaultName() : options.vaultName;
  const pairing = createPairingCodes({ ttlMs: options.pairingTtlMs });
  let boundPort = options.port ?? PHONE_PORT;
  const lastTouched = new Map<string, number>();

  const runVaultWrite = <T>(fn: (root: string) => Promise<Result<T>>): Promise<Result<T>> =>
    options.vault
      ? options.vault.runWrite(fn)
      : withVaultWrite(options.root, () => fn(options.root));

  const runVaultRead = <T>(fn: (root: string) => Promise<Result<T>>): Promise<Result<T>> =>
    options.vault
      ? options.vault.runRead(fn)
      : withVaultRead(options.root, () => fn(options.root));

  const originAllowed = (req: IncomingMessage): boolean => {
    const origin = req.headers.origin;
    return publicOrigin.length > 0 && typeof origin === "string" && origin === publicOrigin;
  };

  const isJson = (req: IncomingMessage): boolean =>
    typeof req.headers["content-type"] === "string" &&
    req.headers["content-type"].split(";")[0]!.trim().toLowerCase() === "application/json";

  const wantsSse = (req: IncomingMessage): boolean =>
    typeof req.headers.accept === "string" &&
    req.headers.accept.toLowerCase().includes("text/event-stream");

  // Per-peer windows for the API. Static assets are exempt.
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
  ): Promise<{ device: PhoneDevice; authMode: "bearer" | "cookie" } | null> {
    const bearer = bearerToken(req);
    const cookie = cookieValue(req.headers.cookie, PHONE_COOKIE_NAME);
    const value = bearer ?? cookie;
    const authMode: "bearer" | "cookie" = bearer ? "bearer" : "cookie";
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
    // Both halves must match: the vault roster AND this machine's local record.
    if (!device || !(await options.machine.holds(device.id, device.tokenHash))) {
      sendJson(res, 401, { error: "unauthorized" });
      return null;
    }
    const now = Date.now();
    const prevTouch = lastTouched.get(device.id) ?? 0;
    if (now - prevTouch >= TOUCH_THROTTLE_MS) {
      lastTouched.set(device.id, now);
      await touchPhoneDevice(options.root, device.id).catch(() => undefined);
    }
    return { device, authMode };
  }

  async function pair(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const body = await readJsonBody(req);
    if (!body.ok) {
      sendJson(res, body.error === "too_large" ? 413 : 400, { error: "malformed" });
      return;
    }
    const raw = body.value as { code?: unknown; deviceName?: unknown; clientType?: unknown };
    const clientType = raw?.clientType === "native" ? "native" : "pwa";
    // Browser/PWA pairing must carry the exact configured Origin. Native clients
    // do not run in a browser origin and must present the one-time pairing code.
    if (clientType === "pwa" && !originAllowed(req)) {
      sendJson(res, 403, { error: "forbidden" });
      return;
    }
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
    try {
      await options.machine.remember(added.value.id, token.tokenHash);
    } catch {
      await removePhoneDevice(options.root, added.value.id);
      sendJson(res, 500, { error: "internal" });
      return;
    }
    lastTouched.set(added.value.id, Date.now());
    options.onQueueChanged?.();
    if (clientType === "native") {
      sendJson(res, 200, {
        deviceId: added.value.id,
        deviceName: added.value.name,
        vaultName: setVaultName(),
        serverTime: new Date().toISOString(),
        token: token.cookieValue,
      });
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
    // Keep exact v1 key set on `/state` so v1 surface tests and clients never shift.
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

  function capabilities(res: ServerResponse): void {
    sendJson(res, 200, {
      apiVersion: PHONE_API_VERSION,
      features: [
        "bearer",
        "chats",
        "chat-stream",
        "notebox",
        "notebox-upload",
        "notebox-attachment",
        "today",
        "practices",
        ...(voiceModelsRoot ? ["voice-models"] : []),
      ],
      limits: {
        draftText: PHONE_DRAFT_MAX_TEXT,
        chatText: PHONE_CHAT_MAX_TEXT,
        noteboxBody: PHONE_NOTEBOX_MAX_BODY,
        uploadBytes: PHONE_UPLOAD_MAX_BYTES,
        taskTitle: PHONE_TASK_TITLE_MAX,
      },
    });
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
    const queued = await runVaultWrite((root) =>
      queuePhoneDraft(
        root,
        {
          clientId: raw.clientId as string,
          deviceId: device.id,
          deviceName: device.name,
          text: raw.text as string,
          captureDate: raw.captureDate as string,
          capturedAt,
        },
        new Date().toISOString(),
      ),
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
    const withdrawn = await runVaultWrite((root) =>
      withdrawPhoneDraft(root, clientId, device.id),
    );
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
    const read = await runVaultRead(async (root) => ({
      ok: true as const,
      value: await readPhoneStudio(root),
    }));
    if (!read.ok) {
      sendJson(res, 500, { error: "internal", message: read.error });
      return;
    }
    sendJson(res, 200, read.value);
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

  // ── v1 & v2 Chat routes ───────────────────────────────────────────────────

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

  async function chatsList(res: ServerResponse): Promise<void> {
    if (!options.chat?.listChats) {
      sendJson(res, 503, {
        error: "companion_unavailable",
        message: "The companion answers through the studio, and it is not on this door.",
      });
      return;
    }
    const listed = await options.chat.listChats();
    if (!listed.ok) {
      sendJson(res, 503, { error: "companion_unavailable", message: listed.error });
      return;
    }
    sendJson(res, 200, { readAt: new Date().toISOString(), chats: listed.value });
  }

  async function chatsCreate(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!options.chat?.createChat) {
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
    const raw = body.value as { title?: unknown };
    const title = typeof raw?.title === "string" ? raw.title.trim().slice(0, 140) : null;
    const created = await options.chat.createChat(title);
    if (!created.ok) {
      sendJson(res, 503, { error: "companion_unavailable", message: created.error });
      return;
    }
    sendJson(res, 201, { chat: created.value });
  }

  async function chatsRead(res: ServerResponse, sessionId: string): Promise<void> {
    if (!isSafePathId(sessionId)) {
      sendJson(res, 400, { error: "malformed" });
      return;
    }
    if (!options.chat?.readThread) {
      sendJson(res, 503, {
        error: "companion_unavailable",
        message: "The companion answers through the studio, and it is not on this door.",
      });
      return;
    }
    const thread = await options.chat.readThread(sessionId);
    if (!thread.ok) {
      sendJson(res, 503, { error: "companion_unavailable", message: thread.error });
      return;
    }
    sendJson(res, 200, { readAt: new Date().toISOString(), thread: thread.value });
  }

  async function chatsSendMessage(
    req: IncomingMessage,
    res: ServerResponse,
    sessionId: string,
  ): Promise<void> {
    if (!isSafePathId(sessionId)) {
      sendJson(res, 400, { error: "malformed" });
      return;
    }
    if (!options.chat?.sendTurn) {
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
    const input = { clientId: raw.clientId, text: raw.text.trim() };

    // Lift the 30s request timeout so long multi-tool companion turns do not
    // abort mid-turn over cellular/tailnet links.
    req.setTimeout(0);
    res.setTimeout(0);

    if (wantsSse(req)) {
      res.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-store",
        Connection: "keep-alive",
      });
      let closed = false;
      res.on("close", () => {
        closed = true;
      });
      const writeSse = (event: string, data: unknown) => {
        if (closed || res.writableEnded) return;
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      };
      const heartbeat = setInterval(() => {
        if (!closed && !res.writableEnded) res.write(": ping\n\n");
      }, SSE_HEARTBEAT_MS);
      try {
        const sent = await options.chat.sendTurn(sessionId, input, (evt) => {
          writeSse(evt.type, evt);
        });
        if (!sent.ok) {
          writeSse("error", {
            type: "error",
            error: sent.error,
            code: sent.code ?? "companion_unavailable",
          });
        }
      } finally {
        clearInterval(heartbeat);
        if (!res.writableEnded) res.end();
      }
      return;
    }

    const sent = await options.chat.sendTurn(sessionId, input);
    if (!sent.ok) {
      sendJson(res, sent.status ?? 503, {
        error: sent.code ?? "companion_unavailable",
        message: sent.error,
      });
      return;
    }
    sendJson(res, 200, {
      reply: sent.reply,
      decisionIds: sent.decisionIds ?? [],
    });
  }

  function chatsRunState(res: ServerResponse, sessionId: string, clientId: string): void {
    if (!isSafePathId(sessionId) || !isClientId(clientId)) {
      sendJson(res, 400, { error: "malformed" });
      return;
    }
    if (!options.chat?.runState) {
      sendJson(res, 404, { error: "not_found" });
      return;
    }
    const run = options.chat.runState(sessionId, clientId);
    if (!run) {
      sendJson(res, 404, { error: "not_found" });
      return;
    }
    sendJson(res, 200, { run });
  }

  // ── v2 Notebox & Voice routes ─────────────────────────────────────────────

  /**
   * The area slug a phone capture may be filed under. Locked and archived
   * areas are invisible to the phone (the area list offers live ones only, and
   * the Notebox read hides items filed to a hidden one), so filing into one is
   * refused like an unknown slug rather than written.
   */
  async function liveNoteboxArea(
    root: string,
    raw: string | null | undefined,
  ): Promise<Result<string | null>> {
    const slug = typeof raw === "string" ? raw.trim() : "";
    if (!slug) return { ok: true, value: null };
    if (!(await isDomainLive(root, slug))) {
      return { ok: false, error: `Unknown domain: ${slug}` };
    }
    return { ok: true, value: slug };
  }

  /** Whether a stored signal's area is one the phone may see. */
  async function signalAreaLive(root: string, domainSlug: string | null): Promise<boolean> {
    const slug = typeof domainSlug === "string" ? domainSlug.trim() : "";
    if (!slug) return true;
    return isDomainLive(root, slug);
  }

  async function noteboxList(res: ServerResponse, searchParams: URLSearchParams): Promise<void> {
    const status = searchParams.get("status");
    const domainSlug = searchParams.get("domain");
    const projectId = searchParams.get("project");
    const rawLimit = searchParams.get("limit");
    const limit = rawLimit ? Number(rawLimit) : undefined;
    const read = await runVaultRead<PhoneNoteboxSnapshot>((root) =>
      readPhoneNotebox(root, { status, domainSlug, projectId, limit }),
    );
    if (!read.ok) {
      sendJson(res, 500, { error: "internal", message: read.error });
      return;
    }
    sendJson(res, 200, read.value);
  }

  async function noteboxCreate(
    req: IncomingMessage,
    res: ServerResponse,
    device: PhoneDevice,
  ): Promise<void> {
    const body = await readJsonBody(req);
    if (!body.ok) {
      sendJson(res, body.error === "too_large" ? 413 : 400, { error: "malformed" });
      return;
    }
    const raw = body.value as {
      clientId?: unknown;
      body?: unknown;
      link?: unknown;
      domainSlug?: unknown;
      projectId?: unknown;
      priority?: unknown;
      type?: unknown;
    };
    const clientId = typeof raw?.clientId === "string" ? raw.clientId : "";
    if (!isClientId(clientId)) {
      sendJson(res, 400, { error: "malformed", message: "clientId must be a UUID v4" });
      return;
    }
    const text = typeof raw?.body === "string" ? raw.body.trim() : "";
    const link = typeof raw?.link === "string" ? raw.link.trim() : "";
    if ((!text && !link) || text.length > PHONE_NOTEBOX_MAX_BODY) {
      sendJson(res, 400, { error: "malformed" });
      return;
    }

    const prior = await lookupPhoneIdempotency(options.root, "notebox", clientId);
    if (prior) {
      const existing = await findSignalItem(prior.resourceId);
      if (existing) {
        sendJson(res, 200, { item: existing, created: false });
        return;
      }
    }

    const input: SignalCreateInput = {
      body: text,
      type:
        raw?.type === "thought" ||
        raw?.type === "idea" ||
        raw?.type === "notice" ||
        raw?.type === "other"
          ? raw.type
          : "thought",
      domainSlug:
        typeof raw?.domainSlug === "string" && raw.domainSlug.trim()
          ? raw.domainSlug.trim()
          : null,
      projectId:
        typeof raw?.projectId === "string" && raw.projectId.trim()
          ? raw.projectId.trim()
          : null,
      priority:
        typeof raw?.priority === "string" &&
        (SIGNAL_PRIORITIES as readonly string[]).includes(raw.priority)
          ? (raw.priority as SignalPriority)
          : null,
      capturedFrom: `Phone (${device.name})`,
      ...(link ? { attachment: { kind: "link", url: link } } : {}),
    };

    const created = await runVaultWrite<SignalRecord>(async (root) => {
      const area = await liveNoteboxArea(root, input.domainSlug);
      if (!area.ok) return { ok: false, error: area.error };
      return createSignal(root, { ...input, domainSlug: area.value });
    });
    if (!created.ok) {
      sendJson(res, 400, { error: "malformed", message: created.error });
      return;
    }
    await recordPhoneIdempotency(options.root, "notebox", clientId, created.value.id);
    options.onQueueChanged?.();
    sendJson(res, 201, { item: toPhoneNoteboxItem(created.value), created: true });
  }

  async function noteboxUpload(
    req: IncomingMessage,
    res: ServerResponse,
    searchParams: URLSearchParams,
    device: PhoneDevice,
  ): Promise<void> {
    const clientId = searchParams.get("clientId") ?? "";
    if (!isClientId(clientId)) {
      sendJson(res, 400, { error: "malformed", message: "clientId must be a UUID v4" });
      return;
    }
    const filename = (searchParams.get("filename") ?? "voice-note.m4a").trim() || "voice-note.m4a";
    const domainSlug = searchParams.get("domainSlug")?.trim() || null;
    const projectId = searchParams.get("projectId")?.trim() || null;
    const caption = (searchParams.get("body") ?? "").trim();
    if (caption.length > PHONE_NOTEBOX_MAX_BODY) {
      sendJson(res, 400, { error: "malformed" });
      return;
    }
    const shouldTranscribe = searchParams.get("transcribe") === "true";
    const rawMime =
      (req.headers["content-type"] ?? "application/octet-stream")
        .split(";")[0]!
        .trim()
        .toLowerCase() || "application/octet-stream";

    const prior = await lookupPhoneIdempotency(options.root, "notebox-upload", clientId);
    if (prior) {
      // Drain incoming body quietly before answering idempotently.
      req.resume();
      const existing = await findSignalItem(prior.resourceId);
      if (existing) {
        sendJson(res, 200, { item: existing, created: false });
        return;
      }
    }

    // Lift timeout for multi-megabyte cellular uploads (capped strictly at 25 MB).
    req.setTimeout(120_000);
    const rawBody = await readRawBody(req, PHONE_UPLOAD_MAX_BYTES);
    if (!rawBody.ok) {
      sendJson(res, rawBody.error === "too_large" ? 413 : 400, {
        error: rawBody.error === "too_large" ? "too_large" : "malformed",
      });
      return;
    }

    const created = await runVaultWrite<SignalRecord>(async (root) => {
      const area = await liveNoteboxArea(root, domainSlug);
      if (!area.ok) return { ok: false, error: area.error };
      return createSignal(root, {
        body: caption,
        type: "thought",
        domainSlug: area.value,
        projectId,
        capturedFrom: `Phone (${device.name})`,
        attachment: {
          kind: "file",
          bytes: rawBody.bytes,
          name: filename,
          mime: rawMime,
        },
      });
    });
    if (!created.ok) {
      sendJson(res, 400, { error: "rejected", message: created.error });
      return;
    }

    await recordPhoneIdempotency(options.root, "notebox-upload", clientId, created.value.id);
    options.onQueueChanged?.();

    const item = toPhoneNoteboxItem(
      created.value,
      shouldTranscribe
        ? {
            signalId: created.value.id,
            status: "pending",
            error: null,
            updatedAt: new Date().toISOString(),
          }
        : null,
    );

    if (shouldTranscribe) {
      void schedulePhoneAudioTranscription({
        root: options.root,
        signalId: created.value.id,
        existingBody: created.value.body,
        bytes: rawBody.bytes,
        filename,
        mime: rawMime,
        transcribe: options.transcribeAudio,
        updateSignalBody: (signalId, nextBody) =>
          runVaultWrite((root) => updateSignal(root, signalId, { body: nextBody })),
        onUpdated: options.onQueueChanged,
      });
    }

    sendJson(res, 201, { item, created: true });
  }

  async function findSignalRecord(id: string): Promise<SignalRecord | null> {
    const listed = await runVaultRead((root) => listSignals(root));
    if (!listed.ok) return null;
    return listed.value.records.find((row) => row.id === id && !row.deletedAt) ?? null;
  }

  async function findSignalItem(id: string): Promise<PhoneNoteboxItem | null> {
    const record = await findSignalRecord(id);
    if (!record) return null;
    // A replay must not hand back an item filed to an area the phone cannot see.
    if (!(await signalAreaLive(options.root, record.domainSlug))) return null;
    const map = await readPhoneTranscriptionMap(options.root);
    return toPhoneNoteboxItem(record, map.get(record.id) ?? null);
  }

  async function noteboxPatch(
    req: IncomingMessage,
    res: ServerResponse,
    id: string,
  ): Promise<void> {
    if (!isSafePathId(id)) {
      sendJson(res, 400, { error: "malformed" });
      return;
    }
    const body = await readJsonBody(req);
    if (!body.ok) {
      sendJson(res, body.error === "too_large" ? 413 : 400, { error: "malformed" });
      return;
    }
    const raw = body.value as Record<string, unknown>;
    if (!raw || typeof raw !== "object") {
      sendJson(res, 400, { error: "malformed" });
      return;
    }
    const patch: SignalUpdatePatch = {};
    if ("body" in raw) {
      if (typeof raw.body !== "string" || raw.body.length > PHONE_NOTEBOX_MAX_BODY) {
        sendJson(res, 400, { error: "malformed" });
        return;
      }
      patch.body = raw.body;
    }
    if ("domainSlug" in raw) {
      if (raw.domainSlug !== null && typeof raw.domainSlug !== "string") {
        sendJson(res, 400, { error: "malformed" });
        return;
      }
      patch.domainSlug = raw.domainSlug;
    }
    if ("projectId" in raw) {
      if (raw.projectId !== null && typeof raw.projectId !== "string") {
        sendJson(res, 400, { error: "malformed" });
        return;
      }
      patch.projectId = raw.projectId;
    }
    if ("priority" in raw) {
      if (
        raw.priority !== null &&
        (typeof raw.priority !== "string" ||
          !(SIGNAL_PRIORITIES as readonly string[]).includes(raw.priority))
      ) {
        sendJson(res, 400, { error: "malformed" });
        return;
      }
      patch.priority = raw.priority as SignalPriority | null;
    }
    if ("status" in raw) {
      if (
        typeof raw.status !== "string" ||
        !(SIGNAL_STATUSES as readonly string[]).includes(raw.status)
      ) {
        sendJson(res, 400, { error: "malformed" });
        return;
      }
      patch.status = raw.status as SignalStatus;
    }

    const updated = await runVaultWrite<SignalRecord>(async (root) => {
      if (patch.domainSlug !== undefined) {
        const area = await liveNoteboxArea(root, patch.domainSlug);
        if (!area.ok) return { ok: false, error: area.error };
        patch.domainSlug = area.value;
      }
      // An item already filed to a locked or archived area is not the phone's
      // to see or change: answer as if it did not exist. A list that cannot be
      // read is a refusal too — failing open would skip the fence.
      const listed = await listSignals(root);
      if (!listed.ok) {
        return { ok: false, error: "Could not read the Notebox" };
      }
      const existing = listed.value.records.find((row) => row.id === id && !row.deletedAt);
      if (existing && !(await signalAreaLive(root, existing.domainSlug))) {
        return { ok: false, error: "Signal not found" };
      }
      return updateSignal(root, id, patch);
    });
    if (!updated.ok) {
      const notFound = /not found/i.test(updated.error);
      sendJson(res, notFound ? 404 : 400, {
        error: notFound ? "not_found" : "malformed",
        message: updated.error,
      });
      return;
    }
    options.onQueueChanged?.();
    const map = await readPhoneTranscriptionMap(options.root);
    sendJson(res, 200, { item: toPhoneNoteboxItem(updated.value, map.get(id) ?? null) });
  }

  /**
   * Serve a Notebox item's stored audio/file/image attachment with Range
   * support (required by iOS AVPlayer / Android ExoPlayer for remote playback).
   * Enforces locked/archived area visibility and vault-core's physical
   * containment + active-content refusal.
   */
  async function noteboxAttachment(
    req: IncomingMessage,
    res: ServerResponse,
    id: string,
  ): Promise<void> {
    if (!isSafePathId(id)) {
      sendJson(res, 400, { error: "malformed" });
      return;
    }
    const loaded = await runVaultRead<{
      bytes: Uint8Array;
      mime: string;
      name: string;
    }>(async (root) => {
      const listed = await listSignals(root);
      if (!listed.ok) return listed;
      const record = listed.value.records.find((row) => row.id === id && !row.deletedAt);
      if (!record || !(await signalAreaLive(root, record.domainSlug))) {
        return { ok: false, error: "not_found" };
      }
      const attachment = record.attachment;
      if (!attachment || attachment.kind === "link") {
        return { ok: false, error: "not_found" };
      }
      if (attachment.kind === "image") {
        const img = await readSignalImage(root, attachment.relPath);
        if (!img.ok) return { ok: false, error: "not_found" };
        return {
          ok: true,
          value: { bytes: img.value.bytes, mime: img.value.mime, name: attachment.name },
        };
      }
      const file = await readSignalFile(root, attachment.relPath);
      if (!file.ok) return { ok: false, error: "not_found" };
      return {
        ok: true,
        value: { bytes: file.value.bytes, mime: file.value.mime, name: attachment.name },
      };
    });
    if (!loaded.ok) {
      sendJson(res, 404, { error: "not_found" });
      return;
    }

    const { bytes, mime, name } = loaded.value;
    const total = bytes.byteLength;
    const safeName = name.replace(/["\\\r\n]/g, "_").slice(0, 160) || "attachment";
    const baseHeaders: Record<string, string> = {
      "Content-Type": mime || "application/octet-stream",
      "Content-Disposition": `inline; filename="${safeName}"`,
      "Accept-Ranges": "bytes",
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    };

    const rangeHeader = req.headers.range;
    if (typeof rangeHeader === "string" && rangeHeader.trim()) {
      const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
      if (!match || (match[1] === "" && match[2] === "")) {
        res.writeHead(416, { "Content-Range": `bytes */${total}`, "Cache-Control": "no-store" });
        res.end();
        return;
      }
      let start: number;
      let end: number;
      if (match[1] === "") {
        const suffix = Number(match[2]);
        start = Math.max(0, total - suffix);
        end = total - 1;
      } else {
        start = Number(match[1]);
        end = match[2] === "" ? total - 1 : Math.min(total - 1, Number(match[2]));
      }
      if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= total) {
        res.writeHead(416, { "Content-Range": `bytes */${total}`, "Cache-Control": "no-store" });
        res.end();
        return;
      }
      const slice = bytes.subarray(start, end + 1);
      res.writeHead(206, {
        ...baseHeaders,
        "Content-Range": `bytes ${start}-${end}/${total}`,
        "Content-Length": String(slice.byteLength),
      });
      res.end(req.method === "HEAD" ? undefined : slice);
      return;
    }

    res.writeHead(200, {
      ...baseHeaders,
      "Content-Length": String(total),
    });
    res.end(req.method === "HEAD" ? undefined : bytes);
  }

  async function noteboxPromote(
    req: IncomingMessage,
    res: ServerResponse,
    id: string,
  ): Promise<void> {
    if (!isSafePathId(id)) {
      sendJson(res, 400, { error: "malformed" });
      return;
    }
    const body = await readJsonBody(req);
    if (!body.ok) {
      sendJson(res, body.error === "too_large" ? 413 : 400, { error: "malformed" });
      return;
    }
    const raw = body.value as {
      mode?: unknown;
      column?: unknown;
      intent?: unknown;
      instruction?: unknown;
      autoSend?: unknown;
      clientId?: unknown;
    };
    const signal = await findSignalRecord(id);
    if (!signal) {
      sendJson(res, 404, { error: "not_found" });
      return;
    }
    if (!(await signalAreaLive(options.root, signal.domainSlug))) {
      sendJson(res, 404, { error: "not_found" });
      return;
    }

    if (raw?.mode === "task") {
      const column =
        raw.column === "today" || raw.column === "this-week" || raw.column === "backlog"
          ? raw.column
          : "today";
      const derived = deriveTaskFromSignal(signal);
      const command: MapCommand = {
        type: "createTask",
        title: derived.title,
        notes: derived.notes,
        column,
        links: {
          signalId: signal.id,
          ...(signal.domainSlug ? { domainSlug: signal.domainSlug } : {}),
          ...(signal.projectId ? { projectId: signal.projectId } : {}),
        },
      };
      const applied = await runVaultWrite(async (root) => {
        const mapped = await applyMapCommand(root, command, "user");
        if (!mapped.ok) return mapped;
        await updateSignal(root, signal.id, { status: "acting" }).catch(() => undefined);
        const createdTask = mapped.value.tasks.find((t) => t.links.signalId === signal.id);
        return {
          ok: true as const,
          value: { taskId: createdTask?.id ?? null, title: derived.title, column },
        };
      });
      if (!applied.ok) {
        sendJson(res, 400, { error: "malformed", message: applied.error });
        return;
      }
      options.onQueueChanged?.();
      sendJson(res, 201, { mode: "task", ...applied.value });
      return;
    }

    if (raw?.mode === "companion") {
      if (!options.chat?.createChat) {
        sendJson(res, 503, {
          error: "companion_unavailable",
          message: "The companion answers through the studio, and it is not on this door.",
        });
        return;
      }
      const intent: PhoneNoteboxProcessIntent =
        raw.intent === "knowledge" || raw.intent === "information" ? raw.intent : "action";
      const instruction = typeof raw.instruction === "string" ? raw.instruction.trim() : null;
      const built = await buildPhoneNoteboxCompanionPrompt(
        options.root,
        signal,
        intent,
        instruction,
      );
      const created = await options.chat.createChat(built.title);
      if (!created.ok) {
        sendJson(res, 503, { error: "companion_unavailable", message: created.error });
        return;
      }
      let reply: string | null = null;
      if (raw.autoSend === true && options.chat.sendTurn) {
        const turnId =
          typeof raw.clientId === "string" && isClientId(raw.clientId)
            ? raw.clientId
            : randomUUID();
        const sent = await options.chat.sendTurn(created.value.id, {
          clientId: turnId,
          text: built.prompt,
        });
        if (!sent.ok) {
          sendJson(res, sent.status ?? 503, {
            error: sent.code ?? "companion_unavailable",
            message: sent.error,
          });
          return;
        }
        reply = sent.reply;
      }
      sendJson(res, 201, {
        mode: "companion",
        sessionId: created.value.id,
        title: created.value.title,
        prompt: built.prompt,
        ...(reply !== null ? { reply } : {}),
      });
      return;
    }

    sendJson(res, 400, { error: "malformed" });
  }

  // ── v2 Today & This week routes ───────────────────────────────────────────

  async function todayRead(res: ServerResponse): Promise<void> {
    const read = await runVaultRead<PhoneTodaySnapshot>((root) => readPhoneToday(root));
    if (!read.ok) {
      sendJson(res, 500, { error: "internal", message: read.error });
      return;
    }
    sendJson(res, 200, read.value);
  }

  async function taskCreate(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const body = await readJsonBody(req);
    if (!body.ok) {
      sendJson(res, body.error === "too_large" ? 413 : 400, { error: "malformed" });
      return;
    }
    const raw = body.value as {
      clientId?: unknown;
      title?: unknown;
      notes?: unknown;
      column?: unknown;
      domainSlug?: unknown;
      projectId?: unknown;
    };
    const clientId = typeof raw?.clientId === "string" ? raw.clientId : "";
    const title = typeof raw?.title === "string" ? raw.title.trim() : "";
    const column = raw?.column === "this-week" ? "this-week" : "today";
    if (!isClientId(clientId) || !title || title.length > PHONE_TASK_TITLE_MAX) {
      sendJson(res, 400, { error: "malformed" });
      return;
    }

    const prior = await lookupPhoneIdempotency(options.root, "task", clientId);
    if (prior) {
      sendJson(res, 200, { taskId: prior.resourceId, created: false });
      return;
    }

    const command: MapCommand = {
      type: "createTask",
      title,
      ...(typeof raw?.notes === "string" && raw.notes.trim() ? { notes: raw.notes.trim() } : {}),
      column,
      links: {
        ...(typeof raw?.domainSlug === "string" && raw.domainSlug.trim()
          ? { domainSlug: raw.domainSlug.trim() }
          : {}),
        ...(typeof raw?.projectId === "string" && raw.projectId.trim()
          ? { projectId: raw.projectId.trim() }
          : {}),
      },
    };
    const applied = await runVaultWrite(async (root) => {
      const beforeIds = new Set<string>();
      const pre = await readPhoneToday(root);
      if (pre.ok) {
        for (const t of [...pre.value.todayTasks, ...pre.value.thisWeekTasks]) {
          beforeIds.add(t.id);
        }
      }
      const resMap = await applyMapCommand(root, command, "user");
      if (!resMap.ok) return resMap;
      const createdTask =
        resMap.value.tasks.find((t) => !beforeIds.has(t.id) && t.title === title) ??
        resMap.value.tasks[resMap.value.tasks.length - 1];
      return {
        ok: true as const,
        value: {
          taskId: createdTask?.id ?? "",
          title: createdTask?.title ?? title,
          column: createdTask?.column ?? column,
        },
      };
    });
    if (!applied.ok) {
      sendJson(res, 400, { error: "malformed", message: applied.error });
      return;
    }
    if (applied.value.taskId) {
      await recordPhoneIdempotency(options.root, "task", clientId, applied.value.taskId);
    }
    options.onQueueChanged?.();
    sendJson(res, 201, { ...applied.value, created: true });
  }

  async function taskComplete(res: ServerResponse, taskId: string): Promise<void> {
    if (!isSafePathId(taskId)) {
      sendJson(res, 400, { error: "malformed" });
      return;
    }
    const applied = await runVaultWrite(async (root) => {
      const state = await loadMapState(root);
      if (!state.ok) return state;
      const task = state.value.tasks.find((row) => row.id === taskId);
      // A task filed to a locked or archived area — or pointing at its project
      // or goal — is not visible to the phone, so it cannot be completed either.
      if (!task || !phoneTaskVisible(task, await readPhoneTaskFence(root))) {
        return { ok: false as const, error: "Task not found" };
      }
      const moved = await applyMapCommand(
        root,
        { type: "moveTask", id: taskId, column: "done" },
        "user",
      );
      if (!moved.ok) return moved;
      return { ok: true as const, value: { id: taskId, column: "done" } };
    });
    if (!applied.ok) {
      const notFound = /not found|unknown/i.test(applied.error);
      sendJson(res, notFound ? 404 : 400, {
        error: notFound ? "not_found" : "malformed",
        message: applied.error,
      });
      return;
    }
    options.onQueueChanged?.();
    sendJson(res, 200, applied.value);
  }

  async function recurringComplete(res: ServerResponse, recurringId: string): Promise<void> {
    if (!isSafePathId(recurringId)) {
      sendJson(res, 400, { error: "malformed" });
      return;
    }
    const applied = await runVaultWrite(async (root) => {
      const done = await applyMapCommand(
        root,
        { type: "completeRecurring", id: recurringId },
        "user",
      );
      if (!done.ok) return done;
      return { ok: true as const, value: { id: recurringId, completed: true } };
    });
    if (!applied.ok) {
      const notFound = /not found|unknown/i.test(applied.error);
      sendJson(res, notFound ? 404 : 400, {
        error: notFound ? "not_found" : "malformed",
        message: applied.error,
      });
      return;
    }
    options.onQueueChanged?.();
    sendJson(res, 200, applied.value);
  }

  async function taskHandover(
    req: IncomingMessage,
    res: ServerResponse,
    taskId: string,
  ): Promise<void> {
    if (!isSafePathId(taskId)) {
      sendJson(res, 400, { error: "malformed" });
      return;
    }
    if (!options.chat?.createChat) {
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
    const raw = body.value as { autoSend?: unknown; clientId?: unknown };
    const built = await runVaultRead((root) => buildPhoneTaskHandover(root, taskId));
    if (!built.ok) {
      const notFound = /not found/i.test(built.error);
      sendJson(res, notFound ? 404 : 400, {
        error: notFound ? "not_found" : "malformed",
        message: built.error,
      });
      return;
    }
    const created = await options.chat.createChat(built.value.title);
    if (!created.ok) {
      sendJson(res, 503, { error: "companion_unavailable", message: created.error });
      return;
    }
    let reply: string | null = null;
    if (raw?.autoSend === true && options.chat.sendTurn) {
      const turnId =
        typeof raw.clientId === "string" && isClientId(raw.clientId)
          ? raw.clientId
          : randomUUID();
      const sent = await options.chat.sendTurn(created.value.id, {
        clientId: turnId,
        text: built.value.brief,
      });
      if (!sent.ok) {
        sendJson(res, sent.status ?? 503, {
          error: sent.code ?? "companion_unavailable",
          message: sent.error,
        });
        return;
      }
      reply = sent.reply;
    }
    sendJson(res, 201, {
      sessionId: created.value.id,
      title: created.value.title,
      brief: built.value.brief,
      ...(reply !== null ? { reply } : {}),
    });
  }

  async function practiceToggle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const body = await readJsonBody(req);
    if (!body.ok) {
      sendJson(res, body.error === "too_large" ? 413 : 400, { error: "malformed" });
      return;
    }
    const raw = body.value as { areaSlug?: unknown; habitId?: unknown };
    if (
      typeof raw?.areaSlug !== "string" ||
      !isSafePathId(raw.areaSlug) ||
      typeof raw?.habitId !== "string" ||
      !isSafePathId(raw.habitId)
    ) {
      sendJson(res, 400, { error: "malformed" });
      return;
    }
    const toggled = await runVaultWrite<PhoneTodayPractice>((root) =>
      togglePhonePractice(root, raw.areaSlug as string, raw.habitId as string),
    );
    if (!toggled.ok) {
      const notFound = /not found|no habits/i.test(toggled.error);
      sendJson(res, notFound ? 404 : 400, {
        error: notFound ? "not_found" : "malformed",
        message: toggled.error,
      });
      return;
    }
    options.onQueueChanged?.();
    sendJson(res, 200, { practice: toggled.value });
  }

  async function unpair(
    res: ServerResponse,
    device: PhoneDevice,
    authMode: "bearer" | "cookie",
  ): Promise<void> {
    lastTouched.delete(device.id);
    await options.machine.forget(device.id).catch(() => undefined);
    await removePhoneDevice(options.root, device.id);
    options.onQueueChanged?.();
    sendJson(
      res,
      200,
      { unpaired: true },
      authMode === "cookie" ? { "Set-Cookie": clearedDeviceCookie() } : {},
    );
  }

  async function sha256VoiceFile(
    filePath: string,
    mtimeMs: number,
    size: number,
  ): Promise<string> {
    const cached = voiceHashCache.get(filePath);
    if (cached && cached.mtimeMs === mtimeMs && cached.size === size) {
      return cached.sha256;
    }
    const sha256 = await new Promise<string>((resolve, reject) => {
      const hash = createHash("sha256");
      const stream = createReadStream(filePath);
      stream.on("data", (chunk) => hash.update(chunk));
      stream.on("error", reject);
      stream.on("end", () => resolve(hash.digest("hex")));
    });
    voiceHashCache.set(filePath, { mtimeMs, size, sha256 });
    return sha256;
  }

  async function resolveAllowedVoiceFile(
    filename: string,
  ): Promise<{ filePath: string; size: number; mtimeMs: number } | null> {
    if (!voiceModelsRoot || !VOICE_MODEL_FILE_ALLOWLIST.has(filename)) return null;
    let realRoot: string;
    try {
      realRoot = await fs.realpath(voiceModelsRoot);
    } catch {
      return null;
    }
    const candidate = path.resolve(realRoot, filename);
    if (path.dirname(candidate) !== realRoot) return null;
    try {
      const realFile = await fs.realpath(candidate);
      if (!realFile.startsWith(realRoot + path.sep)) return null;
      const stat = await fs.stat(realFile);
      if (!stat.isFile()) return null;
      return { filePath: realFile, size: stat.size, mtimeMs: stat.mtimeMs };
    } catch {
      return null;
    }
  }

  async function voiceModelsManifest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!voiceModelsRoot) {
      sendJson(res, 404, { error: "not_found" });
      return;
    }
    const files: Record<string, { sha256: string; bytes: number }> = {};
    for (const name of VOICE_MODEL_FILE_ALLOWLIST) {
      if (name === "SHA256SUMS") continue;
      const resolved = await resolveAllowedVoiceFile(name);
      if (!resolved) continue;
      const sha256 = await sha256VoiceFile(resolved.filePath, resolved.mtimeMs, resolved.size);
      files[name] = { sha256, bytes: resolved.size };
    }
    const payload = JSON.stringify({ version: 1, files });
    res.writeHead(200, {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Length": String(Buffer.byteLength(payload)),
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    });
    res.end(req.method === "HEAD" ? undefined : payload);
  }

  async function voiceModelDownload(
    req: IncomingMessage,
    res: ServerResponse,
    filename: string,
  ): Promise<void> {
    const resolved = await resolveAllowedVoiceFile(filename);
    if (!resolved) {
      sendJson(res, 404, {
        error: "not_found",
        message:
          "Voice model file not found in Studio voice-models directory. Run prepare-model-bundle.sh on your Studio machine.",
      });
      return;
    }

    const total = resolved.size;
    const contentType =
      filename === "SHA256SUMS"
        ? "text/plain; charset=utf-8"
        : filename.endsWith(".gz")
          ? "application/gzip"
          : "application/octet-stream";
    const baseHeaders: Record<string, string> = {
      "Content-Type": contentType,
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Accept-Ranges": "bytes",
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    };

    let start = 0;
    let end = total > 0 ? total - 1 : 0;
    let status = 200;

    const rangeHeader = req.headers.range;
    if (typeof rangeHeader === "string" && rangeHeader.trim()) {
      const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
      if (!match || (match[1] === "" && match[2] === "") || total === 0) {
        res.writeHead(416, { "Content-Range": `bytes */${total}`, "Cache-Control": "no-store" });
        res.end();
        return;
      }
      if (match[1] === "") {
        const suffix = Number(match[2]);
        start = Math.max(0, total - suffix);
        end = total - 1;
      } else {
        start = Number(match[1]);
        end = match[2] === "" ? total - 1 : Math.min(total - 1, Number(match[2]));
      }
      if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= total) {
        res.writeHead(416, { "Content-Range": `bytes */${total}`, "Cache-Control": "no-store" });
        res.end();
        return;
      }
      status = 206;
      baseHeaders["Content-Range"] = `bytes ${start}-${end}/${total}`;
    }

    const length = total === 0 ? 0 : end - start + 1;
    // Lift the 30s API timeout while streaming large (~55 MB) model weights.
    req.setTimeout(0);
    res.setTimeout(0);
    res.writeHead(status, {
      ...baseHeaders,
      "Content-Length": String(length),
    });
    if (req.method === "HEAD" || length === 0) {
      res.end();
      return;
    }

    await new Promise<void>((resolve) => {
      const stream = createReadStream(resolved.filePath, { start, end });
      const cleanup = () => {
        if (!stream.destroyed) stream.destroy();
        resolve();
      };
      req.once("close", cleanup);
      res.once("finish", () => {
        req.off("close", cleanup);
        resolve();
      });
      stream.once("error", () => {
        req.off("close", cleanup);
        if (!res.writableEnded) res.end();
        resolve();
      });
      stream.pipe(res);
    });
  }

  async function serveApi(
    req: IncomingMessage,
    res: ServerResponse,
    pathname: string,
    searchParams: URLSearchParams,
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
    if (method !== "GET" && method !== "HEAD" && method !== "POST" && method !== "PATCH") {
      sendJson(res, 405, { error: "method_not_allowed" });
      return;
    }

    const isMutating = method === "POST" || method === "PATCH";
    const isUploadRoute = method === "POST" && route === "/notebox/upload";

    // Pairing is unauthenticated by definition (guarded by one-time code + rate limit).
    if (method === "POST" && route === "/pair") {
      if (!isJson(req)) {
        sendJson(res, 415, { error: "unsupported_media_type" });
        return;
      }
      await pair(req, res);
      return;
    }

    // Browser CSRF check applies whenever the caller is not using explicit Bearer auth.
    if (isMutating) {
      if (!bearerToken(req) && !originAllowed(req)) {
        sendJson(res, 403, { error: "forbidden" });
        return;
      }
      if (!isUploadRoute && !isJson(req)) {
        sendJson(res, 415, { error: "unsupported_media_type" });
        return;
      }
    }

    const auth = await authenticate(req, res);
    if (!auth) return;
    const { device, authMode } = auth;

    // ── v1 routes ───────────────────────────────────────────────────────────
    if (method === "GET" && route === "/state") {
      await state(res, device);
      return;
    }
    if (method === "GET" && route === "/capabilities") {
      capabilities(res);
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
      const id = decodeSegment(decisionMatch[1]!);
      if (!id) {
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
      const clientId = decodeSegment(withdrawMatch[1]!);
      if (!clientId) {
        sendJson(res, 400, { error: "malformed" });
        return;
      }
      await withdraw(res, device, clientId);
      return;
    }
    if (method === "POST" && route === "/unpair") {
      await unpair(res, device, authMode);
      return;
    }

    // ── v2 Multi-chat routes ────────────────────────────────────────────────
    if (method === "GET" && route === "/chats") {
      await chatsList(res);
      return;
    }
    if (method === "POST" && route === "/chats") {
      await chatsCreate(req, res);
      return;
    }
    const chatMessagesMatch = /^\/chats\/([^/]+)\/messages$/.exec(route);
    if (method === "POST" && chatMessagesMatch) {
      const sessionId = decodeSegment(chatMessagesMatch[1]!);
      if (!sessionId) {
        sendJson(res, 400, { error: "malformed" });
        return;
      }
      await chatsSendMessage(req, res, sessionId);
      return;
    }
    const chatRunMatch = /^\/chats\/([^/]+)\/runs\/([^/]+)$/.exec(route);
    if (method === "GET" && chatRunMatch) {
      const sessionId = decodeSegment(chatRunMatch[1]!);
      const clientId = decodeSegment(chatRunMatch[2]!);
      if (!sessionId || !clientId) {
        sendJson(res, 400, { error: "malformed" });
        return;
      }
      chatsRunState(res, sessionId, clientId);
      return;
    }
    const chatThreadMatch = /^\/chats\/([^/]+)$/.exec(route);
    if (method === "GET" && chatThreadMatch) {
      const sessionId = decodeSegment(chatThreadMatch[1]!);
      if (!sessionId) {
        sendJson(res, 400, { error: "malformed" });
        return;
      }
      await chatsRead(res, sessionId);
      return;
    }

    // ── v2 Notebox & Voice routes ───────────────────────────────────────────
    if (method === "GET" && route === "/notebox") {
      await noteboxList(res, searchParams);
      return;
    }
    if (method === "POST" && route === "/notebox") {
      await noteboxCreate(req, res, device);
      return;
    }
    if (isUploadRoute) {
      await noteboxUpload(req, res, searchParams, device);
      return;
    }
    const noteboxAttachmentMatch = /^\/notebox\/([^/]+)\/attachment$/.exec(route);
    if ((method === "GET" || method === "HEAD") && noteboxAttachmentMatch) {
      const id = decodeSegment(noteboxAttachmentMatch[1]!);
      if (!id) {
        sendJson(res, 400, { error: "malformed" });
        return;
      }
      await noteboxAttachment(req, res, id);
      return;
    }
    const noteboxPromoteMatch = /^\/notebox\/([^/]+)\/promote$/.exec(route);
    if (method === "POST" && noteboxPromoteMatch) {
      const id = decodeSegment(noteboxPromoteMatch[1]!);
      if (!id) {
        sendJson(res, 400, { error: "malformed" });
        return;
      }
      await noteboxPromote(req, res, id);
      return;
    }
    const noteboxItemMatch = /^\/notebox\/([^/]+)$/.exec(route);
    if (method === "PATCH" && noteboxItemMatch) {
      const id = decodeSegment(noteboxItemMatch[1]!);
      if (!id) {
        sendJson(res, 400, { error: "malformed" });
        return;
      }
      await noteboxPatch(req, res, id);
      return;
    }

    // ── v2 On-device voice model bundle routes (authenticated, allowlisted) ─
    if ((method === "GET" || method === "HEAD") && route === "/voice-models/manifest.json") {
      await voiceModelsManifest(req, res);
      return;
    }
    const voiceModelMatch = /^\/voice-models\/([^/]+)$/.exec(route);
    if ((method === "GET" || method === "HEAD") && voiceModelMatch) {
      const filename = decodeSegment(voiceModelMatch[1]!);
      if (!filename) {
        sendJson(res, 400, { error: "malformed" });
        return;
      }
      await voiceModelDownload(req, res, filename);
      return;
    }

    // ── v2 Today & This week routes ─────────────────────────────────────────
    if (method === "GET" && route === "/today") {
      await todayRead(res);
      return;
    }
    if (method === "POST" && route === "/tasks") {
      await taskCreate(req, res);
      return;
    }
    const taskCompleteMatch = /^\/tasks\/([^/]+)\/complete$/.exec(route);
    if (method === "POST" && taskCompleteMatch) {
      const id = decodeSegment(taskCompleteMatch[1]!);
      if (!id) {
        sendJson(res, 400, { error: "malformed" });
        return;
      }
      await taskComplete(res, id);
      return;
    }
    const taskHandoverMatch = /^\/tasks\/([^/]+)\/handover$/.exec(route);
    if (method === "POST" && taskHandoverMatch) {
      const id = decodeSegment(taskHandoverMatch[1]!);
      if (!id) {
        sendJson(res, 400, { error: "malformed" });
        return;
      }
      await taskHandover(req, res, id);
      return;
    }
    const recurringCompleteMatch = /^\/recurring\/([^/]+)\/complete$/.exec(route);
    if (method === "POST" && recurringCompleteMatch) {
      const id = decodeSegment(recurringCompleteMatch[1]!);
      if (!id) {
        sendJson(res, 400, { error: "malformed" });
        return;
      }
      await recurringComplete(res, id);
      return;
    }
    if (method === "POST" && route === "/practices/toggle") {
      await practiceToggle(req, res);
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
      let url: URL;
      let pathname: string;
      try {
        url = new URL(req.url ?? "/", "http://127.0.0.1");
        pathname = decodeURIComponent(url.pathname);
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
        await serveApi(req, res, pathname, url.searchParams);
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
        lastTouched.delete(id);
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
