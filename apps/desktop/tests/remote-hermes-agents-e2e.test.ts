import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import {
  createVault,
  ensureReview,
  getPeriodPack,
  listConnectedAgents,
  markConnectedAgent,
  registerScopedConnectedAgent,
  shiftLocalIsoDate,
  todayLocalIso,
  unlockDomain,
  updateConnectedAgent,
  weekStartOnOrBefore,
} from "@lifequest/vault-core";
import { asAgentChoice } from "../electron/harness/types.ts";
import {
  loadHermesDesktopConnections,
  parseGatewayConnectionsJson,
} from "../electron/hermes-desktop-connections.ts";
import {
  discoverRemoteHermesProfiles,
  provisionRemoteMcpServer,
  reloadActiveRemoteMcpConnections,
  remoteChatStream,
  remoteEnsureProfile,
  remoteModelOptions,
  remoteSessionCreate,
  remoteSessionDelete,
  remoteSessionMessages,
  remoteSessionPatch,
  remoteSessionsList,
  shutdownAllRemoteConnections,
} from "../electron/hermes-remote-transport.ts";
import { formatReviewContext } from "../electron/review-sessions.ts";
import { startPairingDoors } from "../electron/pairing-door.ts";
import {
  ensureCompanionToken,
  ensureRemoteAgentBearer,
} from "../electron/pairing-secrets.ts";
import { setActiveInviteDoor } from "../electron/invite-tunnel-registry.ts";

/**
 * End-to-end proof for remote Hermes Desktop agents (SSH + direct remote URL)
 * and automatic SSH reverse-tunnel scoped MCP grants.
 *
 * Failure modes pinned down up front:
 *   1. `gateway-connections.json` fails to parse valid `ssh`/`remote` entries or
 *      fails to skip `local`, `cloud`, `oauth`, and unsafe SSH host strings.
 *   2. SSH attach fails to probe tickets, attach gateway, forward `-L`, open
 *      reverse `-R`, mint `native-http` / `interactive` tickets, or list profiles.
 *   3. Direct token-authenticated `remote` URL fails to send `X-Hermes-Session-Token`
 *      + custom headers or fails to chat over `/api/ws?token=...`.
 *   4. Adding an SSH remote agent leaks the vault's master companion token, or
 *      writes a raw bearer into `.lifequest/`, or creates a writable grant by default.
 *   5. The remote Hermes twin calling back through the REAL SSH reverse TCP
 *      tunnel (`http://127.0.0.1:<RPORT>/mcp`) is rejected by DOOR-03 Host check,
 *      fails to list tools for its granted area, writes while read-only, or
 *      continues working after Revoke.
 *   6. The real Electron UI rig fails to display SSH & Remote URL agents, explain
 *      scoped MCP in the confirmation modal, add the agent to In LifeQuest +
 *      External MCP agents + dock AgentSwitcher, or leaves console errors.
 */

const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ARTIFACTS = path.join(desktopRoot, "e2e/artifacts");
const REPORT_TRANSPORT = path.join(ARTIFACTS, "remote-hermes-agents.json");
const REPORT_UI = path.join(ARTIFACTS, "remote-hermes-agents-ui.json");
const require = createRequire(import.meta.url);
const electron = require("electron") as string;

/** Minimal RFC 6455 WebSocket server helper (text frames only, zero extra deps). */
function acceptWs(
  req: http.IncomingMessage,
  socket: net.Socket,
  selectedProtocol: string,
  onMessage: (text: string, send: (obj: unknown) => void) => void,
): void {
  const key = String(req.headers["sec-websocket-key"] ?? "");
  const accept = crypto
    .createHash("sha1")
    .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
    .digest("base64");
  const lines = [
    "HTTP/1.1 101 Switching Protocols",
    "Upgrade: websocket",
    "Connection: Upgrade",
    `Sec-WebSocket-Accept: ${accept}`,
    `Sec-WebSocket-Protocol: ${selectedProtocol}`,
    "",
    "",
  ];
  socket.write(lines.join("\r\n"));

  const send = (obj: unknown) => {
    const payload = Buffer.from(JSON.stringify(obj), "utf8");
    const len = payload.length;
    let header: Buffer;
    if (len < 126) {
      header = Buffer.from([0x81, len]);
    } else if (len < 65536) {
      header = Buffer.alloc(4);
      header[0] = 0x81;
      header[1] = 126;
      header.writeUInt16BE(len, 2);
    } else {
      header = Buffer.alloc(10);
      header[0] = 0x81;
      header[1] = 127;
      header.writeBigUInt64BE(BigInt(len), 2);
    }
    socket.write(Buffer.concat([header, payload]));
  };

  let buf = Buffer.alloc(0);
  socket.on("error", () => {
    /* ignore teardown ECONNRESET on Windows */
  });
  socket.on("data", (chunk: Buffer) => {
    buf = Buffer.concat([buf, chunk]);
    while (buf.length >= 2) {
      const opcode = buf[0]! & 0x0f;
      const masked = (buf[1]! & 0x80) !== 0;
      let payloadLen = buf[1]! & 0x7f;
      let offset = 2;
      if (payloadLen === 126) {
        if (buf.length < 4) return;
        payloadLen = buf.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (buf.length < 10) return;
        payloadLen = Number(buf.readBigUInt64BE(2));
        offset = 10;
      }
      const maskLen = masked ? 4 : 0;
      if (buf.length < offset + maskLen + payloadLen) return;
      const mask = masked ? buf.subarray(offset, offset + 4) : null;
      const data = Buffer.from(
        buf.subarray(offset + maskLen, offset + maskLen + payloadLen),
      );
      buf = buf.subarray(offset + maskLen + payloadLen);
      if (mask) {
        for (let i = 0; i < data.length; i++) data[i] = data[i]! ^ mask[i % 4]!;
      }
      if (opcode === 0x8) {
        socket.end();
        return;
      }
      if (opcode === 0x1) {
        onMessage(data.toString("utf8"), send);
      }
    }
  });
}

type GatewayTwin = {
  port: number;
  url: string;
  mcpRegistrations: { name: string; url: string; bearer_token?: string; profile?: string }[];
  mcpReloads: Record<string, unknown>[];
  submittedPrompts: string[];
  headersSeen: Record<string, string | string[] | undefined>[];
  close: () => Promise<void>;
};

async function startHermesGatewayTwin(opts: {
  authKind: "ticket" | "token";
  expectedToken?: string;
  expectedCustomHeader?: [string, string];
  profiles: { name: string; display_name: string }[];
  replyPrefix: string;
}): Promise<GatewayTwin> {
  const sessions = new Map<
    string,
    {
      id: string;
      title: string;
      pinned?: boolean;
      archived?: boolean;
      revision: number;
      generation: number;
      messages: { role: string; content: string }[];
    }
  >();
  const mcpRegistrations: GatewayTwin["mcpRegistrations"] = [];
  const mcpReloads: Record<string, unknown>[] = [];
  const submittedPrompts: string[] = [];
  const headersSeen: GatewayTwin["headersSeen"] = [];

  const server = http.createServer(async (req, res) => {
    headersSeen.push({ ...req.headers });
    const parsed = new URL(req.url ?? "/", "http://127.0.0.1");
    if (opts.authKind === "ticket") {
      const tk = String(req.headers["x-hermes-gateway-ticket"] ?? "");
      if (!tk.startsWith("tk-native-http-")) {
        res.writeHead(401, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "missing ticket" }));
        return;
      }
    } else {
      if (String(req.headers["x-hermes-session-token"] ?? "") !== opts.expectedToken) {
        res.writeHead(401, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "bad session token" }));
        return;
      }
      if (opts.expectedCustomHeader) {
        const [k, v] = opts.expectedCustomHeader;
        if (String(req.headers[k.toLowerCase()] ?? "") !== v) {
          res.writeHead(403, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: "missing custom header" }));
          return;
        }
      }
    }

    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(Buffer.from(c));
    const rawBody = Buffer.concat(chunks).toString("utf8");
    const jsonBody = rawBody ? (JSON.parse(rawBody) as Record<string, unknown>) : {};

    const reply = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };

    if (req.method === "GET" && parsed.pathname === "/api/profiles") {
      reply(200, {
        profiles: opts.profiles.map((p) => ({
          name: p.name,
          display_name: p.display_name,
          has_soul: true,
          has_avatar: false,
        })),
      });
      return;
    }
    if (req.method === "GET" && parsed.pathname === "/api/sessions") {
      // Mirror Hermes' native FastAPI validation (`le=100`): a request with
      // `limit > 100` returns 422 rather than silently succeeding.
      const limitParam = parsed.searchParams.get("limit");
      if (limitParam !== null) {
        const limit = Number(limitParam);
        if (!Number.isInteger(limit) || limit < 0 || limit > 100) {
          reply(422, {
            detail: [
              {
                type: "less_than_equal",
                loc: ["query", "limit"],
                msg: "Input should be less than or equal to 100",
                input: limitParam,
                ctx: { le: 100 },
              },
            ],
          });
          return;
        }
      }
      reply(200, {
        sessions: [...sessions.values()].map((s) => ({
          id: s.id,
          title: s.title,
          source: "desktop",
          updated_at: new Date().toISOString(),
        })),
      });
      return;
    }
    const snapMatch = /^\/api\/sessions\/([^/]+)\/mutation-snapshot$/.exec(parsed.pathname);
    if (req.method === "GET" && snapMatch) {
      const sid = decodeURIComponent(snapMatch[1]!);
      const sess = sessions.get(sid);
      reply(200, {
        session_id: sid,
        exists: Boolean(sess),
        runtime_revision: sess?.revision ?? 0,
        runtime_generation: sess?.generation ?? null,
        project_id: null,
      });
      return;
    }
    const sessionMatch = /^\/api\/sessions\/([^/]+)$/.exec(parsed.pathname);
    if (req.method === "PATCH" && sessionMatch) {
      const sid = decodeURIComponent(sessionMatch[1]!);
      const sess = sessions.get(sid);
      if (!sess) {
        reply(404, { detail: "not_found" });
        return;
      }
      // Enforce Hermes' real fenced mutation contract (HTTP 409 without identity).
      if (
        jsonBody.request_id === undefined &&
        jsonBody.expected_revision === undefined &&
        jsonBody.expected_generation === undefined
      ) {
        reply(409, { detail: "client_upgrade_required" });
        return;
      }
      if (
        typeof jsonBody.request_id !== "string" ||
        !jsonBody.request_id ||
        typeof jsonBody.expected_revision !== "number"
      ) {
        reply(409, { detail: "mutation_identity_required" });
        return;
      }
      if (jsonBody.expected_revision !== sess.revision) {
        reply(409, { detail: "revision_conflict" });
        return;
      }
      if (typeof jsonBody.title === "string") sess.title = jsonBody.title;
      if (typeof jsonBody.pinned === "boolean") sess.pinned = jsonBody.pinned;
      if (typeof jsonBody.archived === "boolean") sess.archived = jsonBody.archived;
      sess.revision += 1;
      reply(200, {
        ok: true,
        session_id: sess.id,
        revision: sess.revision,
        execution_generation: sess.generation,
        operation: "sidebar",
        title: sess.title,
        pinned: Boolean(sess.pinned),
        archived: Boolean(sess.archived),
      });
      return;
    }
    if (req.method === "DELETE" && sessionMatch) {
      const sid = decodeURIComponent(sessionMatch[1]!);
      const sess = sessions.get(sid);
      if (!sess) {
        reply(404, { detail: "not_found" });
        return;
      }
      const reqId = parsed.searchParams.get("request_id");
      const expRev = parsed.searchParams.get("expected_revision");
      const expGen = parsed.searchParams.get("expected_generation");
      if (reqId === null && expRev === null && expGen === null) {
        reply(409, { detail: "client_upgrade_required" });
        return;
      }
      if (!reqId || expRev === null || expGen === null) {
        reply(409, { detail: "mutation_identity_required" });
        return;
      }
      if (Number(expRev) !== sess.revision) {
        reply(409, { detail: "revision_conflict" });
        return;
      }
      if (Number(expGen) !== sess.generation) {
        reply(409, { detail: "stale_generation" });
        return;
      }
      sessions.delete(sid);
      reply(200, { ok: true, deleted_ids: [sid], revision: sess.revision + 1 });
      return;
    }
    const msgMatch = /^\/api\/sessions\/([^/]+)\/messages$/.exec(parsed.pathname);
    if (req.method === "GET" && msgMatch) {
      const sid = decodeURIComponent(msgMatch[1]!);
      const sess = sessions.get(sid);
      reply(200, { messages: sess?.messages ?? [] });
      return;
    }
    if (req.method === "GET" && parsed.pathname === "/api/model/options") {
      reply(200, {
        model: "twin-model-1",
        provider: "twin",
        providers: [
          {
            slug: "twin",
            name: "Twin",
            authenticated: true,
            models: ["twin-model-1"],
          },
        ],
      });
      return;
    }
    if (req.method === "DELETE" && parsed.pathname === "/api/mcp/servers/lifequest") {
      reply(200, { ok: true });
      return;
    }
    if (req.method === "POST" && parsed.pathname === "/api/mcp/servers") {
      mcpRegistrations.push({
        name: String(jsonBody.name ?? ""),
        url: String(jsonBody.url ?? ""),
        bearer_token:
          typeof jsonBody.bearer_token === "string" ? jsonBody.bearer_token : undefined,
        profile: typeof jsonBody.profile === "string" ? jsonBody.profile : undefined,
      });
      reply(200, { name: jsonBody.name, url: jsonBody.url, ok: true });
      return;
    }
    if (req.method === "POST" && parsed.pathname === "/api/mcp/servers/lifequest/test") {
      reply(200, { ok: true, tools: [] });
      return;
    }
    reply(404, { error: `unknown route ${req.method} ${parsed.pathname}` });
  });

  server.on("upgrade", (req, socket) => {
    const parsed = new URL(req.url ?? "/", "http://127.0.0.1");
    if (parsed.pathname !== "/api/ws") {
      socket.destroy();
      return;
    }
    const protos = String(req.headers["sec-websocket-protocol"] ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (opts.authKind === "ticket") {
      const ok = protos.some((p) => p.startsWith("hermes-gateway-ticket.tk-interactive-"));
      if (!ok) {
        socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
        socket.destroy();
        return;
      }
    } else if (parsed.searchParams.get("token") !== opts.expectedToken) {
      socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
      socket.destroy();
      return;
    }

    acceptWs(req, socket as net.Socket, "hermes-gateway-v1", (raw, send) => {
      const frame = JSON.parse(raw) as { id?: number; method?: string; params?: Record<string, unknown> };
      const id = frame.id;
      const params = frame.params ?? {};
      if (frame.method === "ping") {
        send({ jsonrpc: "2.0", id, result: { ok: true } });
        return;
      }
      if (frame.method === "session.create") {
        const sid = `sess_${crypto.randomUUID().slice(0, 8)}`;
        const title = typeof params.title === "string" && params.title ? params.title : "New chat";
        sessions.set(sid, { id: sid, title, revision: 1, generation: 1, messages: [] });
        send({ jsonrpc: "2.0", id, result: { id: sid, session_id: sid, title } });
        return;
      }
      if (frame.method === "session.resume") {
        send({ jsonrpc: "2.0", id, result: { ok: true } });
        return;
      }
      if (frame.method === "reload.mcp") {
        // Mirror Hermes' real `ReloadMcpParams` wire contract (`extra="forbid"`):
        // reject unknown keys such as `profile`, and require explicit consent
        // (`confirm: true` / `always: true`) under default `approvals.mcp_reload_confirm`.
        const allowedKeys = new Set(["session_id", "confirm", "always", "answer", "rev"]);
        const extraKeys = Object.keys(params).filter((k) => !allowedKeys.has(k));
        if (extraKeys.length > 0) {
          send({
            jsonrpc: "2.0",
            id,
            error: {
              code: -32602,
              message: `ReloadMcpParams extra_forbidden: ${extraKeys.join(", ")}`,
            },
          });
          return;
        }
        if (params.confirm !== true && params.always !== true) {
          send({ jsonrpc: "2.0", id, result: { status: "confirm_required" } });
          return;
        }
        mcpReloads.push({ ...params });
        send({ jsonrpc: "2.0", id, result: { status: "reloaded" } });
        return;
      }
      if (frame.method === "prompt.submit") {
        const sid = String(params.session_id ?? "");
        const text = String(params.text ?? "");
        submittedPrompts.push(text);
        const replyText = `${opts.replyPrefix}: ${text.split("\n").pop()?.trim() ?? ""}`;
        const sess = sessions.get(sid);
        if (sess) {
          sess.messages.push({ role: "user", content: text }, { role: "assistant", content: replyText });
        }
        send({ jsonrpc: "2.0", id, result: { status: "started" } });
        setTimeout(() => {
          send({
            jsonrpc: "2.0",
            method: "event",
            params: { type: "message.delta", session_id: sid, payload: { text: replyText } },
          });
          send({
            jsonrpc: "2.0",
            method: "event",
            params: {
              type: "message.complete",
              session_id: sid,
              payload: { status: "complete", outcome: "completed", text: replyText },
            },
          });
        }, 25);
        return;
      }
      send({ jsonrpc: "2.0", id, result: {} });
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address() as net.AddressInfo;
  return {
    port: addr.port,
    url: `http://127.0.0.1:${addr.port}`,
    mcpRegistrations,
    mcpReloads,
    submittedPrompts,
    headersSeen,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

/**
 * Write a real executable fake `ssh` script (executed by `spawn` via
 * `LIFEQUEST_SSH_BIN`) that speaks Hermes Desktop's real SSH attach protocol
 * AND creates real bidirectional TCP relays for `-L` and `-R 127.0.0.1:0:...`.
 */
function writeFakeSshBinary(dir: string, remoteGatewayPort: number): string {
  const scriptPath = path.join(dir, "fake-ssh.cjs");
  const script = `#!/usr/bin/env node
const net = require("node:net");
const readline = require("node:readline");
const fs = require("node:fs");

const args = process.argv.slice(2);
const REMOTE_PORT = ${remoteGatewayPort};
const INSTANCE_ID = "twin-inst-ssh-001";

let localForward = null;
let reverseForward = null;
let isTunnel = false;
let remoteCmd = "";

for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === "-N") { isTunnel = true; continue; }
  if (a === "-L") { localForward = args[++i]; continue; }
  if (a === "-R") { reverseForward = args[++i]; continue; }
  if (a === "-o" || a === "-p" || a === "-i") { i++; continue; }
  if (a === "-T") continue;
}
if (!isTunnel) {
  remoteCmd = args[args.length - 1] || "";
}
if (process.env.LQ_FAKE_SSH_LOG) {
  fs.appendFileSync(
    process.env.LQ_FAKE_SSH_LOG,
    JSON.stringify({ args, remoteCmd, reverseForward }) + "\\n",
  );
}

if (isTunnel && localForward) {
  // Format: 127.0.0.1:<localPort>:<remoteHost>:<remotePort>
  const parts = localForward.split(":");
  const localPort = Number(parts[1]);
  const targetPort = Number(parts[parts.length - 1]);
  const forwardServer = net.createServer((client) => {
    const upstream = net.createConnection({ host: "127.0.0.1", port: targetPort });
    client.pipe(upstream);
    upstream.pipe(client);
    client.on("error", () => upstream.destroy());
    upstream.on("error", () => client.destroy());
  });
  forwardServer.listen(localPort, "127.0.0.1", () => {
    if (reverseForward) {
      // Format: 127.0.0.1:0:127.0.0.1:<inviteDoorPort>
      const rparts = reverseForward.split(":");
      const invitePort = Number(rparts[rparts.length - 1]);
      const revServer = net.createServer((remoteClient) => {
        const localDoor = net.createConnection({ host: "127.0.0.1", port: invitePort });
        remoteClient.pipe(localDoor);
        localDoor.pipe(remoteClient);
        remoteClient.on("error", () => localDoor.destroy());
        localDoor.on("error", () => remoteClient.destroy());
      });
      revServer.listen(0, "127.0.0.1", () => {
        const allocated = revServer.address().port;
        process.stderr.write("Allocated port " + allocated + " for remote forward to 127.0.0.1:" + invitePort + "\\n");
      });
    }
  });
  process.on("SIGTERM", () => process.exit(0));
  return;
}

if (remoteCmd.includes("command -v hermes")) {
  process.stdout.write("/usr/local/bin/hermes\\n");
  process.exit(0);
}
if (remoteCmd.includes("gateway tickets --probe")) {
  process.stdout.write(JSON.stringify({
    protocol: 1,
    purposes: ["native-http", "native-profile-create", "native-profile-registry", "interactive"],
    windows_service_session: false,
  }) + "\\n__LQ_SSH_EXIT=0\\n");
  process.exit(0);
}
if (remoteCmd.includes("gateway attach")) {
  process.stdout.write(JSON.stringify({
    state: "ready",
    endpoint: {
      runtime_protocol: 1,
      api_origin: "http://127.0.0.1:" + REMOTE_PORT,
      instance_id: INSTANCE_ID,
      profile_id: "/remote/.hermes/profiles/coder",
      capabilities: ["session-authority-v1"],
    },
  }) + "\\n__LQ_SSH_EXIT=0\\n");
  process.exit(0);
}
if (remoteCmd.includes("gateway tickets --serve")) {
  process.stdout.write(JSON.stringify({
    type: "hello",
    protocol: 1,
    endpoint: { instance_id: INSTANCE_ID },
  }) + "\\n");
  const rl = readline.createInterface({ input: process.stdin });
  let seq = 1;
  rl.on("line", (line) => {
    const req = JSON.parse(line);
    const id = req && (typeof req.id === "number" || typeof req.id === "string")
      ? req.id
      : null;
    if (id === null) {
      // Mirrors the current Hermes gateway protocol (v1.0.8+): request id is required.
      process.stdout.write(JSON.stringify({
        id: null,
        ok: false,
        error: {
          code: "invalid_request",
          message: "id must be an integer or a string",
        },
      }) + "\\n");
      return;
    }
    const ticket = req.purpose === "interactive"
      ? "tk-interactive-" + (seq++)
      : "tk-native-http-" + (req.profile || "default") + "-" + (seq++);
    process.stdout.write(JSON.stringify({ id, ok: true, ticket }) + "\\n");
  });
  process.on("SIGTERM", () => process.exit(0));
  return;
}
process.stderr.write("Unexpected fake-ssh command: " + remoteCmd + "\\n");
process.exit(1);
`;
  fs.writeFileSync(scriptPath, script, { mode: 0o755 });
  return scriptPath;
}

async function callMcpRaw(
  url: string,
  bearer: string,
  method: string,
  params: unknown = {},
): Promise<{ status: number; json: unknown; raw: string }> {
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      authorization: `Bearer ${bearer}`,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const raw = await res.text();
  let json: unknown = null;
  try {
    json = JSON.parse(raw);
  } catch {
    const dataLine = raw
      .split(/\r?\n/)
      .find((line) => line.startsWith("data:"));
    if (dataLine) {
      try {
        json = JSON.parse(dataLine.slice("data:".length).trim());
      } catch {
        json = null;
      }
    }
  }
  return { status: res.status, json, raw };
}

function devServerUp(): Promise<boolean> {
  return new Promise((resolve) => {
    const sock = net.createConnection({ port: 5173, host: "127.0.0.1" });
    sock.setTimeout(500);
    sock.once("connect", () => {
      sock.destroy();
      resolve(true);
    });
    sock.once("error", () => resolve(false));
    sock.once("timeout", () => {
      sock.destroy();
      resolve(false);
    });
  });
}

describe("remote Hermes Desktop agents E2E (SSH + direct remote URL + scoped reverse-tunnel MCP)", () => {
  it("discovers SSH & URL connections, chats over WS, and auto-wires a scoped revocable MCP grant over reverse tunnel", async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "lq-remote-hermes-"));
    const hermesHome = path.join(tmpRoot, "hermes");
    const vaultRoot = path.join(tmpRoot, "vault");
    const secretsDir = path.join(tmpRoot, "secrets");
    const sshLog = path.join(tmpRoot, "ssh-calls.log");
    fs.mkdirSync(hermesHome, { recursive: true });
    fs.mkdirSync(secretsDir, { recursive: true });

    const sshTwin = await startHermesGatewayTwin({
      authKind: "ticket",
      profiles: [
        { name: "default", display_name: "Homelab Main" },
        { name: "coder", display_name: "Homelab Coder" },
      ],
      replyPrefix: "SSH-REPLY",
    });
    const urlTwin = await startHermesGatewayTwin({
      authKind: "token",
      expectedToken: "remote-static-token-1234567890",
      expectedCustomHeader: ["X-Custom-Edge", "edge-secret-42"],
      profiles: [{ name: "planner", display_name: "VPS Planner" }],
      replyPrefix: "URL-REPLY",
    });

    const fakeSsh = writeFakeSshBinary(tmpRoot, sshTwin.port);
    const prevSshBin = process.env.LIFEQUEST_SSH_BIN;
    const prevSshLog = process.env.LQ_FAKE_SSH_LOG;
    process.env.LIFEQUEST_SSH_BIN = fakeSsh;
    process.env.LQ_FAKE_SSH_LOG = sshLog;
    const readSshCalls = (): { args: string[]; remoteCmd: string; reverseForward: string | null }[] => {
      if (!fs.existsSync(sshLog)) return [];
      return fs
        .readFileSync(sshLog, "utf8")
        .split(/\r?\n/)
        .filter((line) => line.trim() !== "")
        .map((line) => JSON.parse(line));
    };

    // 1. Verify parser filters unsupported & malicious entries while keeping valid ssh + token remote.
    const connectionsDoc = {
      version: 2,
      primary: "local",
      connections: [
        { id: "local", kind: "local", label: "This device" },
        {
          id: "homelab",
          kind: "ssh",
          label: "Homelab",
          host: "homelab.ts.net",
          user: "karms",
          port: 22,
        },
        {
          id: "vps-url",
          kind: "remote",
          label: "VPS",
          url: urlTwin.url,
          authMode: "token",
          token: { encoding: "plain", value: "remote-static-token-1234567890" },
          headers: {
            "X-Custom-Edge": { encoding: "plain", value: "edge-secret-42" },
          },
        },
        {
          id: "plain-http-remote",
          kind: "remote",
          label: "Plain HTTP Box",
          url: "http://remote-hermes.example.com:8642",
          authMode: "token",
          token: { encoding: "plain", value: "would-travel-in-clear" },
          headers: {},
        },
        {
          id: "nous-cloud",
          kind: "cloud",
          label: "Hermes Cloud",
          url: "https://cloud.hermes.example",
          authMode: "oauth",
        },
        {
          id: "oauth-remote",
          kind: "remote",
          label: "OAuth Box",
          url: "https://oauth.example",
          authMode: "oauth",
        },
        {
          id: "bad-ssh",
          kind: "ssh",
          label: "Injected",
          host: "-oProxyCommand=id",
          port: 22,
        },
      ],
    };
    const rawConnectionsJson = JSON.stringify(connectionsDoc, null, 2);
    fs.writeFileSync(
      path.join(hermesHome, "gateway-connections.json"),
      rawConnectionsJson,
      "utf8",
    );

    const parsed = parseGatewayConnectionsJson(rawConnectionsJson);
    assert.deepEqual(
      parsed.connections.map((c) => `${c.kind}:${c.id}`),
      ["ssh:homelab", "remote:vps-url"],
    );
    assert.equal(parsed.skipped.length, 4);
    const plainHttpSkip = parsed.skipped.find((s) => s.id === "plain-http-remote");
    assert.ok(plainHttpSkip, "A non-local plain-http remote connection must be skipped");
    assert.match(plainHttpSkip!.reason, /https/i);

    // 2. Boot a real vault and real Invite MCP door on test ports.
    const created = await createVault(vaultRoot, "Remote Proof Vault");
    assert.equal(created.ok, true);
    const vaultId = created.ok ? created.value.lifequest.id : "";
    await unlockDomain(vaultRoot, "career");
    await unlockDomain(vaultRoot, "health");
    const masterCompanionToken = await ensureCompanionToken(secretsDir, vaultId);

    const LOCAL_PORT = 18_743;
    const INVITE_PORT = 18_746;
    const doors = await startPairingDoors({
      root: vaultRoot,
      vaultId,
      secretsDir,
      localPort: LOCAL_PORT,
      invitePort: INVITE_PORT,
    });
    assert.equal(doors.inviteError, null);
    setActiveInviteDoor(doors.invitePort, doors.registerInviteTunnelPort);

    try {
      const loaded = await loadHermesDesktopConnections(hermesHome);
      assert.equal(loaded.connections.length, 2);

      // 3. Discover remote profiles across BOTH SSH and direct remote URL!
      const discovery = await discoverRemoteHermesProfiles(hermesHome);
      assert.deepEqual(discovery.connectionErrors, []);
      assert.deepEqual(
        discovery.profiles.map((p) => p.ref).sort(),
        ["remote:homelab:coder", "remote:homelab:default", "remote:vps-url:planner"],
      );
      // Regression: the fake gateway requires a request id (as Hermes v1.0.8+
      // does) and echoes it. The SSH scan must still return its profiles.
      assert.deepEqual(
        discovery.profiles
          .filter((p) => p.connectionId === "homelab")
          .map((p) => p.ref)
          .sort(),
        ["remote:homelab:coder", "remote:homelab:default"],
        "id-gated gateway scan must return the SSH connection's profiles",
      );

      // Scanning is a READ: it attaches only to a gateway that is already
      // running — never `--start`s one and never opens the Invite-door
      // reverse tunnel for a saved machine the operator has not added.
      const discoveryCalls = readSshCalls();
      const discoveryAttach = discoveryCalls.filter((c) =>
        c.remoteCmd.includes("gateway attach"),
      );
      assert.ok(discoveryAttach.length > 0, "Expected the scan to attach read-only");
      assert.equal(
        discoveryAttach.some((c) => /\s--start\b/.test(c.remoteCmd)),
        false,
        "A profile scan must never start a remote Hermes gateway (--start)",
      );
      assert.equal(
        discoveryCalls.some((c) => c.reverseForward !== null),
        false,
        "A profile scan must never open a reverse tunnel into the Invite MCP door (-R)",
      );

      // Regression: the IPC choice gate (`asAgentChoice`) must pass remote
      // Hermes refs through instead of silently collapsing them to `"pi"`,
      // while still rejecting malformed/traversal refs.
      assert.equal(
        asAgentChoice("hermes:remote:homelab:coder"),
        "hermes:remote:homelab:coder",
      );
      assert.equal(asAgentChoice("hermes:coder"), "hermes:coder");
      assert.equal(asAgentChoice("hermes"), "hermes");
      assert.equal(asAgentChoice("pi"), "pi");
      assert.equal(asAgentChoice("hermes:remote:local:coder"), "pi");
      assert.equal(asAgentChoice("hermes:remote:homelab:../etc"), "pi");
      assert.equal(asAgentChoice("hermes:../evil"), "pi");
      assert.equal(asAgentChoice("hermes:"), "pi");

      // 4. Ensure SSH profile & verify automatic reverse tunnel was allocated.
      const sshReady = await remoteEnsureProfile(hermesHome, "homelab", "coder");
      assert.equal(sshReady.connectionKind, "ssh");
      assert.ok(
        sshReady.mcpReversePort && sshReady.mcpReversePort > 0,
        "Expected SSH reverse tunnel port to be allocated for Invite MCP door",
      );
      const ensureCalls = readSshCalls();
      assert.ok(
        ensureCalls.some(
          (c) => c.remoteCmd.includes("gateway attach") && /\s--start\b/.test(c.remoteCmd),
        ),
        "Activating an added SSH agent must attach with --start",
      );
      assert.ok(
        ensureCalls.some((c) => c.reverseForward !== null),
        "Activating an added SSH agent must open the reverse tunnel",
      );

      // 5. Mint dedicated scoped bearer (NOT master companion token) & register active read-only Career grant.
      const bearerRecord = await ensureRemoteAgentBearer(
        secretsDir,
        vaultId,
        "remote:homelab:coder",
      );
      assert.notEqual(bearerRecord.bearer, masterCompanionToken);
      const reg = await registerScopedConnectedAgent(vaultRoot, {
        name: "coder (Homelab)",
        fingerprint: bearerRecord.fingerprint,
        domainSlugs: ["career"],
      });
      assert.equal(reg.ok, true);
      if (!reg.ok) throw new Error(reg.error);
      assert.equal(reg.value.status, "active");
      assert.equal(reg.value.access, "read");
      assert.equal(reg.value.schedule, false);
      assert.deepEqual(reg.value.domainSlugs, ["career"]);

      // Verify raw bearer NEVER landed in `.lifequest/`.
      const connectedJson = fs.readFileSync(
        path.join(vaultRoot, ".lifequest", "connected-agents.json"),
        "utf8",
      );
      assert.equal(connectedJson.includes(bearerRecord.bearer), false);

      // 6. Provision `lifequest` MCP server on the remote SSH profile & verify the URL points to the reverse tunnel.
      // Must also synchronously trigger `reload.mcp` with `{ confirm: true }` (no `profile` key) BEFORE returning.
      const prov = await provisionRemoteMcpServer(
        hermesHome,
        "homelab",
        "coder",
        bearerRecord.bearer,
      );
      assert.equal(prov.ok, true);
      assert.equal(sshTwin.mcpRegistrations.length, 1);
      assert.equal(
        sshTwin.mcpReloads.length,
        1,
        "provisionRemoteMcpServer must synchronously reload MCP over WS before returning",
      );
      assert.equal(sshTwin.mcpReloads[0]?.confirm, true);
      assert.equal("profile" in (sshTwin.mcpReloads[0] ?? {}), false);
      const registeredMcp = sshTwin.mcpRegistrations[0]!;
      assert.equal(registeredMcp.name, "lifequest");
      assert.equal(
        registeredMcp.url,
        `http://127.0.0.1:${sshReady.mcpReversePort}/mcp`,
      );
      assert.equal(registeredMcp.bearer_token, bearerRecord.bearer);
      assert.notEqual(registeredMcp.bearer_token, masterCompanionToken);

      // Seed an open weekly review with `career` (granted) and `health` (ungranted) pages.
      const weekPeriod = weekStartOnOrBefore(
        shiftLocalIsoDate(todayLocalIso(), -7)!,
        "monday",
      );
      const seededCareer = await ensureReview(vaultRoot, {
        cadence: "weekly",
        period: weekPeriod,
        scope: "career",
      });
      assert.equal(seededCareer.ok, true);
      const seededHealth = await ensureReview(vaultRoot, {
        cadence: "weekly",
        period: weekPeriod,
        scope: "health",
      });
      assert.equal(seededHealth.ok, true);

      // 7. Act as the remote Hermes agent calling BACK through the REAL reverse TCP tunnel!
      const toolsRes = await callMcpRaw(
        registeredMcp.url,
        registeredMcp.bearer_token!,
        "tools/list",
      );
      assert.equal(
        toolsRes.status,
        200,
        `Expected 200 over SSH reverse tunnel, got ${toolsRes.status}: ${toolsRes.raw}`,
      );
      const toolsList = ((toolsRes.json as { result?: { tools?: { name: string }[] } })?.result?.tools ?? []).map(
        (t) => t.name,
      );
      assert.ok(toolsList.includes("list_documents"), "Expected read tool list_documents");
      assert.ok(toolsList.includes("get_review"), "Expected read tool get_review");
      assert.equal(
        toolsList.includes("update_document"),
        false,
        "Read-only grant must not advertise write tool update_document",
      );
      assert.equal(
        toolsList.includes("write_review"),
        false,
        "Read-only grant must not advertise write_review",
      );
      assert.equal(
        toolsList.includes("get_companion_brief"),
        false,
        "Remote Invite door must never expose companion-only get_companion_brief",
      );
      assert.equal(
        toolsList.includes("set_companion_brief"),
        false,
        "Remote Invite door must never expose companion-only set_companion_brief",
      );

      // Read inside granted area (`career`) succeeds.
      const readCareer = await callMcpRaw(
        registeredMcp.url,
        registeredMcp.bearer_token!,
        "tools/call",
        { name: "list_documents", arguments: { domainSlug: "career" } },
      );
      assert.equal(readCareer.status, 200);
      assert.equal(readCareer.raw.includes("FORBIDDEN"), false);

      // Write attempt while read-only is refused FORBIDDEN.
      const writeBlocked = await callMcpRaw(
        registeredMcp.url,
        registeredMcp.bearer_token!,
        "tools/call",
        {
          name: "update_document",
          arguments: { domainSlug: "career", kind: "what", bodyMarkdown: "hacked" },
        },
      );
      assert.equal(writeBlocked.status, 200);
      assert.ok(writeBlocked.raw.includes("FORBIDDEN"), writeBlocked.raw);

      // 7b. Enable Write on the remote agent's `career` grant -> `write_review` & `mark_review_done`
      //     unlock strictly for `career`, while `overall`, ungranted `health`, and companion brief stay FORBIDDEN.
      const upgraded = await updateConnectedAgent(vaultRoot, reg.value.id, { access: "write" });
      assert.equal(upgraded.ok, true);
      await reloadActiveRemoteMcpConnections();
      assert.equal(
        sshTwin.mcpReloads.length,
        2,
        "Grant updates must be able to trigger an immediate MCP reload on live remote WS sessions",
      );

      const writeToolsRes = await callMcpRaw(
        registeredMcp.url,
        registeredMcp.bearer_token!,
        "tools/list",
      );
      const writeToolsList = (
        (writeToolsRes.json as { result?: { tools?: { name: string }[] } })?.result?.tools ?? []
      ).map((t) => t.name);
      assert.ok(writeToolsList.includes("write_review"), "Write-enabled remote agent must see write_review");
      assert.ok(writeToolsList.includes("mark_review_done"), "Write-enabled remote agent must see mark_review_done");
      assert.equal(writeToolsList.includes("unlock_review"), false, "unlock_review must stay companion-only");
      assert.equal(writeToolsList.includes("get_companion_brief"), false, "get_companion_brief must stay companion-only");
      assert.equal(writeToolsList.includes("set_companion_brief"), false, "set_companion_brief must stay companion-only");

      const careerPageRes = await callMcpRaw(
        registeredMcp.url,
        registeredMcp.bearer_token!,
        "tools/call",
        { name: "get_review", arguments: { cadence: "weekly", period: weekPeriod, scope: "career" } },
      );
      const careerPagePayload = JSON.parse(
        ((careerPageRes.json as { result?: { content?: { text: string }[] } })?.result?.content?.[0]?.text) ?? "{}",
      ) as { page?: { rev: number } };
      assert.equal(typeof careerPagePayload.page?.rev, "number");

      const writeCareerReview = await callMcpRaw(
        registeredMcp.url,
        registeredMcp.bearer_token!,
        "tools/call",
        {
          name: "write_review",
          arguments: {
            cadence: "weekly",
            period: weekPeriod,
            scope: "career",
            baseRev: careerPagePayload.page!.rev,
            body: "# Career\n\n## Look-back\nShipped remote review.\n\n## Keep\nFocus.\n\n## Change\nLess churn.\n\n## Next-period intent\nClose Q4.\n",
          },
        },
      );
      const writeCareerPayload = JSON.parse(
        ((writeCareerReview.json as { result?: { content?: { text: string }[] } })?.result?.content?.[0]?.text) ?? "{}",
      ) as { scope?: string; page?: { bodyMarkdown: string }; review?: { scopes?: Record<string, unknown> } };
      assert.equal(writeCareerPayload.scope, "career");
      assert.match(writeCareerPayload.page?.bodyMarkdown ?? "", /Shipped remote review/);
      assert.deepEqual(
        Object.keys(writeCareerPayload.review?.scopes ?? {}),
        ["career"],
        "write_review response must project review scopes to the grant only (never leak health/overall)",
      );

      const writeOverallBlocked = await callMcpRaw(
        registeredMcp.url,
        registeredMcp.bearer_token!,
        "tools/call",
        {
          name: "write_review",
          arguments: { cadence: "weekly", period: weekPeriod, scope: "overall", baseRev: 1, body: "# Overall" },
        },
      );
      assert.ok(writeOverallBlocked.raw.includes("FORBIDDEN"), writeOverallBlocked.raw);

      const writeHealthBlocked = await callMcpRaw(
        registeredMcp.url,
        registeredMcp.bearer_token!,
        "tools/call",
        {
          name: "write_review",
          arguments: { cadence: "weekly", period: weekPeriod, scope: "health", baseRev: 1, body: "# Health" },
        },
      );
      assert.ok(writeHealthBlocked.raw.includes("FORBIDDEN"), writeHealthBlocked.raw);

      const briefBlocked = await callMcpRaw(
        registeredMcp.url,
        registeredMcp.bearer_token!,
        "tools/call",
        { name: "get_companion_brief", arguments: {} },
      );
      assert.ok(briefBlocked.raw.includes("FORBIDDEN"), briefBlocked.raw);

      // Verify remote review context omits companion-brief instructions while local keeps them.
      const careerPack = await getPeriodPack(vaultRoot, {
        cadence: "weekly",
        period: weekPeriod,
        scope: "career",
      });
      const remoteReviewCtx = formatReviewContext({
        kind: "review",
        pack: careerPack,
        scope: "career",
        domainName: "Career",
        cadence: "weekly",
        scopedRemote: true,
      });
      assert.equal(remoteReviewCtx.includes("set_companion_brief"), false);
      assert.equal(remoteReviewCtx.includes("get_companion_brief"), false);
      assert.ok(remoteReviewCtx.includes("write_review"));
      assert.ok(remoteReviewCtx.includes("mark_review_done"));
      const localReviewCtx = formatReviewContext({
        kind: "review",
        pack: careerPack,
        scope: "career",
        domainName: "Career",
        cadence: "weekly",
      });
      assert.ok(localReviewCtx.includes("set_companion_brief"));

      // 8. Revoking the ConnectedAgent immediately cuts off the remote agent over the reverse tunnel.
      const revoked = await markConnectedAgent(vaultRoot, reg.value.id, "revoked");
      assert.equal(revoked.ok, true);
      const afterRevoke = await callMcpRaw(
        registeredMcp.url,
        registeredMcp.bearer_token!,
        "tools/call",
        { name: "list_documents", arguments: { domainSlug: "career" } },
      );
      assert.ok(afterRevoke.raw.includes("PAIRING_REVOKED"), afterRevoke.raw);

      // 9. Chat + sessions + model catalog over BOTH SSH (ticket WS) and direct token URL (`?token=` WS).
      const sshSession = await remoteSessionCreate(hermesHome, "homelab", "coder", "SSH Chat");
      assert.equal(sshSession.ok, true);
      if (!sshSession.ok) throw new Error(sshSession.error);
      const sshEvents: string[] = [];
      const sshChat = await remoteChatStream(
        hermesHome,
        "homelab",
        "coder",
        sshSession.value.id,
        "ping over ssh",
        { domainName: "Career", domainSlug: "career", aboutMe: "", locked: false, vaultOpen: true },
        (evt) => {
          if (evt.type === "assistant.final") sshEvents.push(evt.text);
        },
      );
      assert.equal(
        sshChat.ok,
        true,
        `Ticket-authenticated chat turn failed: ${sshChat.ok ? "" : sshChat.error}`,
      );
      assert.ok(sshEvents.some((t) => t.includes("SSH-REPLY: ping over ssh")));
      assert.ok(
        sshTwin.submittedPrompts.length > 0,
        "Expected prompt text recorded on SSH gateway twin",
      );
      const sshPrompt = sshTwin.submittedPrompts[0]!;
      assert.ok(
        sshPrompt.includes("scoped Invite door"),
        "Remote SSH agent prompt must identify the scoped Invite door",
      );
      assert.equal(
        sshPrompt.includes("At the START of every session, call get_companion_brief"),
        false,
        "Remote SSH agent prompt must not tell the agent to call companion-only get_companion_brief",
      );

      const sshList = await remoteSessionsList(hermesHome, "homelab", "coder");
      assert.equal(sshList.ok, true);
      const sshMsgs = await remoteSessionMessages(hermesHome, "homelab", "coder", sshSession.value.id);
      assert.equal(sshMsgs.ok, true);
      const sshModels = await remoteModelOptions(hermesHome, "homelab", "coder");
      assert.equal(sshModels.ok, true);

      // Fenced PATCH (rename + pin) and fenced DELETE over SSH must send
      // `request_id` + `expected_revision` + `expected_generation` (never 409).
      const sshPatched = await remoteSessionPatch(
        hermesHome,
        "homelab",
        "coder",
        sshSession.value.id,
        { title: "Renamed SSH Chat", pinned: true },
      );
      assert.equal(
        sshPatched.ok,
        true,
        `Fenced remote session patch failed: ${sshPatched.ok ? "" : sshPatched.error}`,
      );
      if (sshPatched.ok) {
        assert.equal(sshPatched.value.title, "Renamed SSH Chat");
        assert.equal(sshPatched.value.pinned, true);
      }
      const sshDeleted = await remoteSessionDelete(
        hermesHome,
        "homelab",
        "coder",
        sshSession.value.id,
      );
      assert.equal(
        sshDeleted.ok,
        true,
        `Fenced remote session delete failed: ${sshDeleted.ok ? "" : sshDeleted.error}`,
      );
      const sshListAfterDelete = await remoteSessionsList(hermesHome, "homelab", "coder");
      assert.equal(sshListAfterDelete.ok, true);
      if (sshListAfterDelete.ok) {
        assert.equal(
          sshListAfterDelete.value.some((s) => s.id === sshSession.value.id),
          false,
          "Deleted remote session still appeared in remoteSessionsList",
        );
      }

      const urlReady = await remoteEnsureProfile(hermesHome, "vps-url", "planner");
      assert.equal(urlReady.connectionKind, "remote");
      assert.equal(urlReady.mcpReversePort, null);
      const urlSession = await remoteSessionCreate(hermesHome, "vps-url", "planner", "URL Chat");
      assert.equal(urlSession.ok, true);
      if (!urlSession.ok) throw new Error(urlSession.error);
      const urlEvents: string[] = [];
      const urlChat = await remoteChatStream(
        hermesHome,
        "vps-url",
        "planner",
        urlSession.value.id,
        "ping over url",
        { domainName: "Career", domainSlug: "career", aboutMe: "", locked: false, vaultOpen: true },
        (evt) => {
          if (evt.type === "assistant.final") urlEvents.push(evt.text);
        },
      );
      assert.equal(urlChat.ok, true);
      assert.ok(urlEvents.some((t) => t.includes("URL-REPLY: ping over url")));

      const rosterAfter = await listConnectedAgents(vaultRoot);
      assert.equal(rosterAfter.ok, true);

      fs.mkdirSync(ARTIFACTS, { recursive: true });
      fs.writeFileSync(
        REPORT_TRANSPORT,
        `${JSON.stringify(
          {
            pass: true,
            discoveredRefs: discovery.profiles.map((p) => p.ref),
            sshReversePort: sshReady.mcpReversePort,
            scanNeverStartedGateway: discoveryAttach.every((c) => !/\s--start\b/.test(c.remoteCmd)),
            scanNeverTunneled: discoveryCalls.every((c) => c.reverseForward === null),
            plainHttpRemoteSkipped: Boolean(plainHttpSkip),
            activatedAgentStarted: ensureCalls.some(
              (c) => c.remoteCmd.includes("gateway attach") && /\s--start\b/.test(c.remoteCmd),
            ),
            activatedAgentTunneled: ensureCalls.some((c) => c.reverseForward !== null),
            mcpToolsListed: toolsList.length,
            mcpWriteToolsListed: writeToolsList.length,
            mcpReloadsCount: sshTwin.mcpReloads.length,
            scopedWriteReviewOk: writeCareerPayload.scope === "career",
            overallWriteReviewBlocked: writeOverallBlocked.raw.includes("FORBIDDEN"),
            ungrantedWriteReviewBlocked: writeHealthBlocked.raw.includes("FORBIDDEN"),
            companionBriefBlocked: briefBlocked.raw.includes("FORBIDDEN"),
            sshReply: sshEvents[0] ?? null,
            sshFencedPatchOk: sshPatched.ok,
            sshFencedDeleteOk: sshDeleted.ok,
            urlReply: urlEvents[0] ?? null,
            revokedBlocked: afterRevoke.raw.includes("PAIRING_REVOKED"),
          },
          null,
          2,
        )}\n`,
      );
    } finally {
      shutdownAllRemoteConnections();
      setActiveInviteDoor(null, null);
      await doors.close();
      await sshTwin.close();
      await urlTwin.close();
      if (prevSshBin === undefined) delete process.env.LIFEQUEST_SSH_BIN;
      else process.env.LIFEQUEST_SSH_BIN = prevSshBin;
      if (prevSshLog === undefined) delete process.env.LQ_FAKE_SSH_LOG;
      else process.env.LQ_FAKE_SSH_LOG = prevSshLog;
      try {
        fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
      } catch {
        /* best effort cleanup on Windows */
      }
    }
  });

  it("renders remote SSH & URL agents in Electron Agents UI and dock AgentSwitcher", async () => {
    const up = await devServerUp();
    assert.equal(
      up,
      true,
      "Vite dev server is not listening on 127.0.0.1:5173 — run via /root/.local/bin/lifequest-e2e",
    );
    const rig = path.join(desktopRoot, "e2e/remote-hermes-agents.electron.mjs");
    await new Promise<void>((resolve, reject) => {
      execFile(
        electron,
        [rig],
        {
          cwd: desktopRoot,
          env: {
            ...process.env,
            ELECTRON_DISABLE_SANDBOX: "1",
          },
          timeout: 60_000,
        },
        (err, stdout, stderr) => {
          if (err) {
            reject(
              new Error(
                `Electron rig failed: ${err.message}\nSTDOUT:\n${stdout}\nSTDERR:\n${stderr}`,
              ),
            );
            return;
          }
          resolve();
        },
      );
    });
    assert.ok(fs.existsSync(REPORT_UI), `Missing UI report: ${REPORT_UI}`);
    const report = JSON.parse(fs.readFileSync(REPORT_UI, "utf8")) as {
      pass: boolean;
      failures: string[];
      screenshots: string[];
    };
    assert.equal(report.pass, true, `UI rig failures: ${report.failures.join("; ")}`);
    for (const shot of report.screenshots) {
      const full = path.join(ARTIFACTS, shot);
      assert.ok(fs.existsSync(full) && fs.statSync(full).size > 1000, `Missing screenshot ${shot}`);
    }
  });
});
