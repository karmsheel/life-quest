/**
 * Remote Hermes transport piggybacking on Hermes Desktop's saved connections
 * (`<hermesRoot>/gateway-connections.json`).
 *
 * Supports the two v1 remote protocols:
 *   1. `ssh`: mirrors Hermes Desktop's `ssh-connection.ts` + `ssh-gateway-attach.ts`:
 *      - Uses the system `ssh` binary (`BatchMode=yes`, inherits `~/.ssh/config`,
 *        agent, jump hosts, keys; ControlMaster on POSIX).
 *      - Probes `hermes gateway tickets --probe --json` and attaches via
 *        `hermes --profile <p> gateway attach [--start] --json`.
 *      - Opens an SSH tunnel forwarding a local loopback port (`-L`) to the remote
 *        gateway's `api_origin`, AND an automatic reverse tunnel (`-R`) from the
 *        remote loopback back to LifeQuest's Invite MCP door (`8646` or E2E port)
 *        so the remote Hermes agent can call scoped LifeQuest MCP tools.
 *      - Keeps `hermes --profile <p> gateway tickets --serve --json` open to mint
 *        per-request `native-http` tickets (`X-Hermes-Gateway-Ticket`) and per-WS
 *        `interactive` tickets (`hermes-gateway-ticket.<ticket>`).
 *   2. `remote` (token): talks directly to the saved HTTP(S) base URL with
 *      `X-Hermes-Session-Token` (+ any saved custom headers) and `/api/ws?token=...`.
 *
 * Chat turns travel over the same `GatewayContinuation` (`hermes-gateway-v1`)
 * module LifeQuest already uses, so every renderer timeline, approval card, Stop
 * and Steer path works identically for local and remote Hermes agents.
 */
import { spawn, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import {
  buildSecretWebSocketDial,
  secretFetch,
  type SecretBinding,
} from "./secret-transport.ts";
import {
  findHermesDesktopConnection,
  loadHermesDesktopConnections,
  type HermesDesktopConnection,
  type HermesSshConnection,
  type HermesTokenRemoteConnection,
} from "./hermes-desktop-connections.ts";
import {
  GatewayContinuation,
  type GatewayEndpoint,
} from "./hermes-gateway-ws.ts";
import {
  buildInstructions,
  createdSessionFromPayload,
  messagesFromPayload,
  modelCatalogFromPayload,
  sessionFromPayload,
  sessionsFromPayload,
  type ChatStreamEvent,
  type ChatStreamOutcome,
  type CompanionInstructionsInput,
  type CompanionModelCatalog,
  type HermesSession,
  type TranscriptMessage,
} from "./companion-client.ts";
import {
  formatRemoteProfileRef,
  isSafeSegment,
} from "../shared/hermes-profile-ref.ts";
import {
  getActiveInviteDoorPort,
  registerInviteTunnelPort,
} from "./invite-tunnel-registry.ts";

const SSH_CONNECT_TIMEOUT_SECS = 15;
const SSH_EXEC_TIMEOUT_MS = 25_000;
const SSH_ATTACH_TIMEOUT_MS = 60_000;
const TICKET_HELLO_TIMEOUT_MS = 20_000;
const TICKET_REQUEST_TIMEOUT_MS = 15_000;
const TUNNEL_READY_TIMEOUT_MS = 15_000;
const DISCOVER_TIMEOUT_MS = 12_000;
const REST_TIMEOUT_MS = 20_000;
const CONTROL_PERSIST_SECONDS = 300;
const EXIT_MARKER = "__LQ_SSH_EXIT=";
const WS_PROTOCOL = "hermes-gateway-v1";

/** One profile discovered on a remote Hermes Desktop connection. */
export type RemoteDiscoveredProfile = {
  /** Canonical LifeQuest ref: `remote:<connectionId>:<profile>`. */
  ref: string;
  /** Profile slug on the remote machine (`default`, `coder`, ...). */
  profile: string;
  displayName: string | null;
  connectionId: string;
  connectionLabel: string;
  connectionKind: "ssh" | "remote";
  host?: string;
  url?: string;
  isDefault: boolean;
  hasSoul: boolean;
  hasConfig: boolean;
  hasAvatar: boolean;
};

export type RemoteDiscoveryResult = {
  profiles: RemoteDiscoveredProfile[];
  connectionErrors: { connectionId: string; label: string; error: string }[];
};

export type RemoteReadyInfo = {
  connectionId: string;
  connectionLabel: string;
  connectionKind: "ssh" | "remote";
  profile: string;
  baseUrl: string;
  port: number;
  host?: string;
  url?: string;
  mcpReversePort: number | null;
  mcpReverseWarning?: string;
};

type GatewayTicketsProbe = {
  protocol: number;
  purposes: string[];
  windowsServiceSession: boolean;
};

type AttachedRemoteEndpoint = {
  apiOrigin: string;
  instanceId: string;
  profileId: string;
  capabilities: string[];
};

// ── SSH process helpers ────────────────────────────────────────────────────

function sshSpawnSpec(args: string[]): { command: string; args: string[] } {
  const override = process.env.LIFEQUEST_SSH_BIN?.trim();
  if (override) {
    // On Windows a Node-based test shim (`fake-ssh.cjs`) cannot execute via
    // POSIX shebang directly; run it through Node without invoking a shell.
    if (process.platform === "win32" && /\.(?:cjs|mjs|js)$/i.test(override)) {
      return { command: process.execPath, args: [override, ...args] };
    }
    return { command: override, args };
  }
  return { command: "ssh", args };
}

function sshTarget(conn: HermesSshConnection): string {
  return conn.user ? `${conn.user}@${conn.host}` : conn.host;
}

function controlSocketPath(conn: HermesSshConnection): string | null {
  if (process.platform === "win32") return null;
  const uid = typeof process.getuid === "function" ? process.getuid() : 0;
  const dir = path.join(os.tmpdir(), `lifequest-ssh-${uid}`);
  try {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  } catch {
    return null;
  }
  const hash = crypto
    .createHash("sha256")
    .update(JSON.stringify([conn.id, conn.user ?? "", conn.host, conn.port, conn.keyPath ?? ""]))
    .digest("hex")
    .slice(0, 16);
  const candidate = path.join(dir, `${hash}.sock`);
  // Keep comfortably under macOS's 104-byte AF_UNIX sun_path budget (+17 chars temp suffix).
  if (Buffer.byteLength(candidate) + 20 > 104) return null;
  return candidate;
}

function sshBaseArgs(
  conn: HermesSshConnection,
  opts: { useMux?: boolean } = {},
): string[] {
  const controlPath = opts.useMux !== false ? controlSocketPath(conn) : null;
  const args: string[] = [];
  if (controlPath) {
    args.push(
      "-o",
      `ControlPath=${controlPath}`,
      "-o",
      "ControlMaster=auto",
      "-o",
      `ControlPersist=${CONTROL_PERSIST_SECONDS}`,
    );
  }
  args.push(
    "-o",
    "BatchMode=yes",
    "-o",
    "StrictHostKeyChecking=accept-new",
    "-o",
    "ExitOnForwardFailure=yes",
    "-o",
    `ConnectTimeout=${SSH_CONNECT_TIMEOUT_SECS}`,
    "-o",
    "ServerAliveInterval=15",
    "-o",
    "ServerAliveCountMax=3",
    "-o",
    "TCPKeepAlive=yes",
    "-p",
    String(conn.port),
  );
  if (conn.keyPath) {
    args.push("-i", conn.keyPath);
  }
  return args;
}

function shellSingleQuote(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

function expandRemoteCommand(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (trimmed.startsWith("~/")) {
    return `"$HOME/"${shellSingleQuote(trimmed.slice(2))}`;
  }
  return shellSingleQuote(trimmed);
}

function sshExec(
  conn: HermesSshConnection,
  remoteCommand: string,
  timeoutMs = SSH_EXEC_TIMEOUT_MS,
): Promise<{ stdout: string; stderr: string; code: number | null }> {
  const args = [
    ...sshBaseArgs(conn),
    "-T",
    sshTarget(conn),
    remoteCommand,
  ];
  return new Promise((resolve, reject) => {
    let child: ChildProcess;
    try {
      const spec = sshSpawnSpec(args);
      child = spawn(spec.command, spec.args, {
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
      });
    } catch (err) {
      reject(err instanceof Error ? err : new Error(String(err)));
      return;
    }
    let stdout = "";
    let stderr = "";
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn();
    };
    const timer = setTimeout(() => {
      try {
        child.kill("SIGKILL");
      } catch {
        /* already gone */
      }
      finish(() =>
        reject(
          new Error(
            `SSH command to ${conn.label} timed out after ${Math.round(timeoutMs / 1000)}s.`,
          ),
        ),
      );
    }, timeoutMs);
    timer.unref?.();

    child.stdout?.on("data", (chunk: Buffer | string) => {
      stdout += String(chunk);
    });
    child.stderr?.on("data", (chunk: Buffer | string) => {
      stderr += String(chunk);
    });
    child.once("error", (err) => finish(() => reject(err)));
    child.once("close", (code) =>
      finish(() => resolve({ stdout, stderr, code })),
    );
  });
}

function pickLocalFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      const port = addr && typeof addr === "object" ? addr.port : 0;
      server.close(() => {
        if (port > 0) resolve(port);
        else reject(new Error("Could not allocate a local loopback port."));
      });
    });
  });
}

function canConnectTcp(port: number, host = "127.0.0.1"): Promise<boolean> {
  return new Promise((resolve) => {
    const sock = net.createConnection({ port, host });
    const done = (ok: boolean) => {
      sock.removeAllListeners();
      sock.destroy();
      resolve(ok);
    };
    sock.setTimeout(500);
    sock.once("connect", () => done(true));
    sock.once("error", () => done(false));
    sock.once("timeout", () => done(false));
  });
}

function lastJsonLine(stdout: string): Record<string, unknown> | null {
  const lines = stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.startsWith("{"));
  for (let i = lines.length - 1; i >= 0; i--) {
    try {
      const parsed: unknown = JSON.parse(lines[i]!);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      continue;
    }
  }
  return null;
}

function validateLoopbackOrigin(rawOrigin: unknown): {
  origin: string;
  host: string;
  port: number;
} | null {
  if (typeof rawOrigin !== "string" || !rawOrigin) return null;
  let parsed: URL;
  try {
    parsed = new URL(rawOrigin);
  } catch {
    return null;
  }
  if (
    parsed.protocol !== "http:" ||
    !["127.0.0.1", "[::1]", "localhost"].includes(parsed.hostname) ||
    parsed.username ||
    parsed.password ||
    parsed.pathname !== "/" ||
    parsed.search ||
    parsed.hash ||
    !parsed.port
  ) {
    return null;
  }
  const port = Number.parseInt(parsed.port, 10);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  return {
    origin: rawOrigin.replace(/\/$/, ""),
    host: parsed.hostname,
    port,
  };
}

// ── Ticket line channel (`hermes gateway tickets --serve --json`) ──────────

type PendingTicket = {
  id: number;
  resolve: (value: Record<string, unknown>) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

class SshTicketChannel {
  private readonly conn: HermesSshConnection;
  private readonly remoteCommand: string;
  private readonly expectedInstanceId: string;
  private child: ChildProcess | null = null;
  private buffer = "";
  private closed = false;
  private helloPromise: Promise<Record<string, unknown>>;
  private resolveHello!: (value: Record<string, unknown>) => void;
  private rejectHello!: (err: Error) => void;
  private helloSettled = false;
  private pending = new Map<number, PendingTicket>();
  private nextId = 1;
  private stderrTail = "";

  constructor(
    conn: HermesSshConnection,
    remoteCommand: string,
    expectedInstanceId: string,
  ) {
    this.conn = conn;
    this.remoteCommand = remoteCommand;
    this.expectedInstanceId = expectedInstanceId;
    this.helloPromise = new Promise((resolve, reject) => {
      this.resolveHello = resolve;
      this.rejectHello = reject;
    });
    this.start();
  }

  get isOpen(): boolean {
    return !this.closed && this.child !== null && this.child.exitCode === null;
  }

  private start(): void {
    const args = [
      ...sshBaseArgs(this.conn),
      "-T",
      sshTarget(this.conn),
      this.remoteCommand,
    ];
    let child: ChildProcess;
    try {
      const spec = sshSpawnSpec(args);
      child = spawn(spec.command, spec.args, {
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
      });
    } catch (err) {
      this.failAll(err instanceof Error ? err : new Error(String(err)));
      return;
    }
    this.child = child;

    const helloTimer = setTimeout(() => {
      if (!this.helloSettled) {
        this.failAll(
          new Error(`Remote Hermes ticket channel on ${this.conn.label} did not answer hello.`),
        );
      }
    }, TICKET_HELLO_TIMEOUT_MS);
    helloTimer.unref?.();

    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      this.buffer += chunk;
      let idx = this.buffer.indexOf("\n");
      while (idx !== -1) {
        const line = this.buffer.slice(0, idx).trim();
        this.buffer = this.buffer.slice(idx + 1);
        idx = this.buffer.indexOf("\n");
        if (!line) continue;
        this.handleLine(line, helloTimer);
      }
    });
    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", (chunk: string) => {
      this.stderrTail = (this.stderrTail + chunk).slice(-1000);
    });
    child.once("error", (err) => {
      clearTimeout(helloTimer);
      this.failAll(err);
    });
    child.once("close", (code) => {
      clearTimeout(helloTimer);
      const detail = this.stderrTail.trim();
      this.failAll(
        new Error(
          detail
            ? `Remote Hermes ticket channel closed (${code ?? "signal"}): ${detail}`
            : `Remote Hermes ticket channel closed (${code ?? "signal"}).`,
        ),
      );
    });
  }

  private handleLine(line: string, helloTimer: ReturnType<typeof setTimeout>): void {
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      return;
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return;
    const obj = parsed as Record<string, unknown>;

    if (!this.helloSettled) {
      clearTimeout(helloTimer);
      if (obj.type === "error") {
        const err = obj.error as { message?: unknown; code?: unknown } | undefined;
        this.failAll(
          new Error(
            `Remote ticket channel refused: ${String(err?.message ?? err?.code ?? "unknown")}`,
          ),
        );
        return;
      }
      const endpoint =
        obj.endpoint && typeof obj.endpoint === "object"
          ? (obj.endpoint as Record<string, unknown>)
          : null;
      if (obj.type !== "hello" || obj.protocol !== 1) {
        this.failAll(new Error("Remote ticket channel answered with an unknown hello."));
        return;
      }
      if (
        this.expectedInstanceId &&
        endpoint?.instance_id !== this.expectedInstanceId
      ) {
        this.failAll(
          new Error("Remote ticket channel reached a different gateway than attach did."),
        );
        return;
      }
      this.helloSettled = true;
      this.resolveHello(obj);
      return;
    }

    let next: PendingTicket | undefined;
    if (obj.id !== undefined && obj.id !== null) {
      // Correlate strictly by id: a late reply for a timed-out request carries
      // an id we no longer track and must not resolve an unrelated request.
      if (typeof obj.id === "number") {
        next = this.pending.get(obj.id);
        if (!next) return;
        this.pending.delete(obj.id);
      } else {
        // The gateway only echoes integer ids we generated; any other id is unknown.
        return;
      }
    } else {
      // Older Hermes gateways ignore request ids and omit id from replies.
      const oldest = this.pending.values().next();
      if (oldest.done) return;
      next = oldest.value;
      this.pending.delete(next.id);
    }
    clearTimeout(next.timer);
    next.resolve(obj);
  }

  async waitReady(): Promise<void> {
    await this.helloPromise;
  }

  async mint(
    purpose: "native-http" | "interactive",
    profile?: string | null,
  ): Promise<string> {
    await this.helloPromise;
    if (!this.isOpen || !this.child?.stdin) {
      throw new Error(`Remote ticket channel on ${this.conn.label} is closed.`);
    }
    const id = this.nextId++;
    const payload: Record<string, unknown> = { id, purpose };
    if (purpose !== "interactive" && profile) {
      payload.profile = profile;
    }
    const reply = await new Promise<Record<string, unknown>>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pending.delete(id)) {
          reject(new Error(`Timed out minting ${purpose} ticket on ${this.conn.label}.`));
        }
      }, TICKET_REQUEST_TIMEOUT_MS);
      timer.unref?.();
      this.pending.set(id, { id, resolve, reject, timer });
      try {
        this.child!.stdin!.write(`${JSON.stringify(payload)}\n`);
      } catch (err) {
        clearTimeout(timer);
        if (this.pending.delete(id)) {
          reject(err instanceof Error ? err : new Error(String(err)));
        }
      }
    });
    if (reply.ok === true && typeof reply.ticket === "string" && reply.ticket) {
      return reply.ticket;
    }
    const err = reply.error as { message?: unknown; code?: unknown } | undefined;
    throw new Error(
      `Remote gateway refused ticket: ${String(err?.message ?? err?.code ?? "unknown")}`,
    );
  }

  close(): void {
    this.failAll(new Error("Remote ticket channel closed."));
  }

  private failAll(err: Error): void {
    if (this.closed) return;
    this.closed = true;
    if (!this.helloSettled) {
      this.helloSettled = true;
      this.rejectHello(err);
    }
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(err);
    }
    this.pending.clear();
    const child = this.child;
    this.child = null;
    if (child && child.exitCode === null) {
      try {
        child.stdin?.end();
      } catch {
        /* ignore */
      }
      try {
        child.kill("SIGTERM");
      } catch {
        /* ignore */
      }
    }
  }
}

// ── SSH tunnel (`-L` forward + optional `-R` reverse forward for Invite MCP) ─

type ActiveSshTunnel = {
  child: ChildProcess;
  localPort: number;
  remoteHost: string;
  remotePort: number;
  mcpReversePort: number | null;
  mcpReverseWarning?: string;
  releaseInviteHostPort: (() => void) | null;
  close: () => void;
};

async function openSshTunnelOnce(
  conn: HermesSshConnection,
  remoteHost: string,
  remotePort: number,
  inviteDoorPort: number | null,
): Promise<ActiveSshTunnel> {
  const localPort = await pickLocalFreePort();
  const forwardSpec = `127.0.0.1:${localPort}:${remoteHost}:${remotePort}`;
  // Tunnel uses its own non-mux connection (`useMux: false`) so `kill()` cleanly
  // tears down both `-L` and `-R` forwards without dangling on ControlPersist.
  const args = [
    ...sshBaseArgs(conn, { useMux: false }),
    "-N",
    "-L",
    forwardSpec,
  ];
  if (inviteDoorPort !== null) {
    args.push("-R", `127.0.0.1:0:127.0.0.1:${inviteDoorPort}`);
  }
  args.push(sshTarget(conn));

  const spec = sshSpawnSpec(args);
  const child = spawn(spec.command, spec.args, {
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });

  let stderrBuf = "";
  let allocatedReversePort: number | null = null;
  let exited = false;
  let exitDetail = "";
  let releaseInviteHostPort: (() => void) | null = null;

  const close = () => {
    if (releaseInviteHostPort) {
      releaseInviteHostPort();
      releaseInviteHostPort = null;
    }
    if (child.exitCode === null) {
      try {
        child.kill("SIGTERM");
      } catch {
        /* already gone */
      }
    }
  };

  child.stderr?.setEncoding("utf8");
  child.stderr?.on("data", (chunk: string) => {
    stderrBuf += chunk;
    if (allocatedReversePort === null) {
      const match = /Allocated port (\d+) for remote forward/i.exec(stderrBuf);
      if (match) {
        const parsed = Number.parseInt(match[1] ?? "", 10);
        if (Number.isInteger(parsed) && parsed > 0 && parsed <= 65535) {
          allocatedReversePort = parsed;
        }
      }
    }
  });
  child.once("error", (err) => {
    exited = true;
    exitDetail = err.message;
  });
  child.once("close", (code) => {
    exited = true;
    exitDetail =
      stderrBuf.trim() || `SSH tunnel exited (${code ?? "signal"}).`;
    if (releaseInviteHostPort) {
      releaseInviteHostPort();
      releaseInviteHostPort = null;
    }
  });

  const deadline = Date.now() + TUNNEL_READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (exited) {
      close();
      throw new Error(exitDetail || `SSH tunnel to ${conn.label} closed early.`);
    }
    const localUp = await canConnectTcp(localPort);
    if (localUp && (inviteDoorPort === null || allocatedReversePort !== null)) {
      if (allocatedReversePort !== null) {
        releaseInviteHostPort = registerInviteTunnelPort(allocatedReversePort);
      }
      return {
        child,
        localPort,
        remoteHost,
        remotePort,
        mcpReversePort: allocatedReversePort,
        releaseInviteHostPort,
        close,
      };
    }
    await new Promise((r) => setTimeout(r, 120));
  }

  // If the local forward came up even without an Allocated port message (e.g. an
  // ssh wrapper that doesn't echo it), keep the local forward and note no reverse port.
  if (!exited && (await canConnectTcp(localPort))) {
    return {
      child,
      localPort,
      remoteHost,
      remotePort,
      mcpReversePort: allocatedReversePort,
      ...(inviteDoorPort !== null && allocatedReversePort === null
        ? {
            mcpReverseWarning:
              "SSH tunnel connected, but the remote SSH server did not allocate a reverse port for LifeQuest MCP tools.",
          }
        : {}),
      releaseInviteHostPort,
      close,
    };
  }

  close();
  throw new Error(
    stderrBuf.trim() ||
      `SSH tunnel to ${conn.label} did not open within ${Math.round(TUNNEL_READY_TIMEOUT_MS / 1000)}s.`,
  );
}

async function openSshTunnel(
  conn: HermesSshConnection,
  remoteHost: string,
  remotePort: number,
  allowReverseForward = true,
): Promise<ActiveSshTunnel> {
  // Only a connection for an added/active agent may open the reverse forward
  // into the Invite MCP door. A scan (discovery) keeps the local forward only.
  const invitePort = allowReverseForward ? getActiveInviteDoorPort() : null;
  if (invitePort === null) {
    return openSshTunnelOnce(conn, remoteHost, remotePort, null);
  }
  try {
    return await openSshTunnelOnce(conn, remoteHost, remotePort, invitePort);
  } catch (err) {
    // If the SSH server rejected reverse forwarding (`AllowTcpForwarding no`),
    // retry with the local gateway forward only so chat still works cleanly.
    const msg = err instanceof Error ? err.message : String(err);
    if (/remote port forwarding failed|administratively prohibited|reverse/i.test(msg)) {
      const fallback = await openSshTunnelOnce(conn, remoteHost, remotePort, null);
      return {
        ...fallback,
        mcpReverseWarning:
          "The remote SSH server refused reverse port forwarding, so vault MCP tools could not be auto-wired.",
      };
    }
    throw err;
  }
}

// ── SSH attach sequence (mirrors Hermes Desktop's `ssh-gateway-attach.ts`) ─

async function locateRemoteHermes(conn: HermesSshConnection): Promise<string> {
  if (conn.remoteHermesPath) {
    return expandRemoteCommand(conn.remoteHermesPath);
  }
  const cmd =
    'sh -lc \'command -v hermes 2>/dev/null || ([ -x "$HOME/.local/bin/hermes" ] && echo "$HOME/.local/bin/hermes") || ([ -x /usr/local/bin/hermes ] && echo /usr/local/bin/hermes)\'';
  const res = await sshExec(conn, cmd, SSH_EXEC_TIMEOUT_MS);
  const found = res.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  if (!found) {
    throw new Error(
      `Could not find the Hermes CLI on ${conn.label}. Set the remote Hermes path in Hermes Desktop or add hermes to PATH.`,
    );
  }
  return expandRemoteCommand(found);
}

async function probeRemoteTickets(
  conn: HermesSshConnection,
  hermesCmd: string,
): Promise<GatewayTicketsProbe> {
  const res = await sshExec(
    conn,
    `(${hermesCmd} gateway tickets --probe --json 2>/dev/null); echo "${EXIT_MARKER}$?"`,
    SSH_EXEC_TIMEOUT_MS,
  );
  const cleaned = res.stdout.replace(/__LQ_SSH_EXIT=\d+/g, "");
  const payload = lastJsonLine(cleaned);
  if (
    !payload ||
    payload.protocol !== 1 ||
    !Array.isArray(payload.purposes)
  ) {
    throw new Error(
      `Hermes on ${conn.label} is too old to attach via gateway tickets. Update Hermes on ${conn.label}.`,
    );
  }
  const purposes = payload.purposes.filter(
    (entry): entry is string => typeof entry === "string",
  );
  if (!purposes.includes("native-http") || !purposes.includes("interactive")) {
    throw new Error(
      `Hermes on ${conn.label} does not advertise the gateway ticket capabilities LifeQuest needs.`,
    );
  }
  return {
    protocol: 1,
    purposes,
    windowsServiceSession: payload.windows_service_session === true,
  };
}

async function attachRemoteGateway(
  conn: HermesSshConnection,
  hermesCmd: string,
  profile: string,
  start: boolean,
): Promise<AttachedRemoteEndpoint> {
  const pinned = isSafeSegment(profile) ? profile : "default";
  const cmd =
    `${hermesCmd} --profile ${pinned} gateway attach${start ? " --start" : ""} --json --timeout 45 2>/dev/null; echo "${EXIT_MARKER}$?"`;
  const res = await sshExec(conn, cmd, SSH_ATTACH_TIMEOUT_MS);
  const cleaned = res.stdout.replace(/__LQ_SSH_EXIT=\d+/g, "");
  const payload = lastJsonLine(cleaned);
  if (!payload) {
    throw new Error(
      `Hermes on ${conn.label} did not return a gateway attach answer.`,
    );
  }
  const rawEndpoint =
    payload.endpoint && typeof payload.endpoint === "object"
      ? (payload.endpoint as Record<string, unknown>)
      : null;
  if (payload.state !== "ready" || !rawEndpoint) {
    const message =
      typeof payload.message === "string" && payload.message.trim()
        ? payload.message.trim()
        : `Hermes gateway on ${conn.label} is not ready (${String(payload.state ?? "unknown")}).`;
    throw new Error(message);
  }
  const validated = validateLoopbackOrigin(rawEndpoint.api_origin);
  const instanceId =
    typeof rawEndpoint.instance_id === "string" ? rawEndpoint.instance_id : "";
  const profileId =
    typeof rawEndpoint.profile_id === "string" ? rawEndpoint.profile_id : "";
  const capabilities = Array.isArray(rawEndpoint.capabilities)
    ? rawEndpoint.capabilities.filter((v): v is string => typeof v === "string")
    : [];
  if (!validated || !instanceId || rawEndpoint.runtime_protocol !== 1) {
    throw new Error(
      `Hermes on ${conn.label} returned an unusable gateway endpoint.`,
    );
  }
  return {
    apiOrigin: validated.origin,
    instanceId,
    profileId,
    capabilities,
  };
}

// ── Connection pool & live state ───────────────────────────────────────────

type LiveSshState = {
  kind: "ssh";
  conn: HermesSshConnection;
  hermesCmd: string;
  endpoint: AttachedRemoteEndpoint;
  tunnel: ActiveSshTunnel;
  tickets: SshTicketChannel;
  baseUrl: string;
};

type LiveTokenRemoteState = {
  kind: "remote";
  conn: HermesTokenRemoteConnection;
  baseUrl: string;
};

type LiveConnectionState = LiveSshState | LiveTokenRemoteState;

const liveConnections = new Map<string, LiveConnectionState>();
const connectingPromises = new Map<string, Promise<LiveConnectionState>>();
const wsClients = new Map<string, GatewayContinuation>();

function wsKey(connectionId: string, profile: string): string {
  return `${connectionId}\0${profile}`;
}

/**
 * Pool key for a live connection. SSH state is pinned to one profile — the
 * attached gateway serves that profile's API origin and the ticket channel runs
 * `gateway tickets --serve` under that profile — so the pool keeps one state per
 * connection AND profile. Two profiles on the same saved machine must never
 * share the first profile's gateway or ticket server.
 */
function liveKey(connectionId: string, profile?: string): string {
  return wsKey(connectionId, profile ?? "");
}

/** Any healthy live state for a connection (a read-only scan can reuse one). */
function findLiveConnection(connectionId: string): LiveConnectionState | null {
  const prefix = `${connectionId}\0`;
  for (const [key, state] of liveConnections) {
    if (key.startsWith(prefix) && isLiveStateHealthy(state)) return state;
  }
  return null;
}

function isLiveStateHealthy(state: LiveConnectionState): boolean {
  if (state.kind === "remote") return true;
  return (
    state.tunnel.child.exitCode === null &&
    state.tickets.isOpen
  );
}

function teardownConnection(connectionId: string, profile?: string): void {
  const prefix = `${connectionId}\0`;
  const onlyKey = profile === undefined ? null : wsKey(connectionId, profile);
  for (const [key, client] of wsClients) {
    if (!key.startsWith(prefix)) continue;
    if (onlyKey !== null && key !== onlyKey) continue;
    client.close();
    wsClients.delete(key);
  }
  for (const [key, existing] of liveConnections) {
    if (!key.startsWith(prefix)) continue;
    if (onlyKey !== null && key !== onlyKey) continue;
    liveConnections.delete(key);
    if (existing.kind === "ssh") {
      existing.tickets.close();
      existing.tunnel.close();
    }
  }
}

async function connectSsh(
  conn: HermesSshConnection,
  profileHint?: string,
  options: { discovery?: boolean } = {},
): Promise<LiveSshState> {
  const discovery = options.discovery === true;
  const hermesCmd = await locateRemoteHermes(conn);
  const probe = await probeRemoteTickets(conn, hermesCmd);
  const targetProfile = profileHint || conn.remoteProfile || "default";
  // Discovery is a read: it only attaches to a gateway that is ALREADY
  // running. `--start` and the Invite-door reverse tunnel belong to a
  // connection the operator added/activated, never to a profile scan.
  const endpoint = await attachRemoteGateway(
    conn,
    hermesCmd,
    targetProfile,
    !discovery && !probe.windowsServiceSession,
  );
  const parsedOrigin = validateLoopbackOrigin(endpoint.apiOrigin)!;
  const tunnel = await openSshTunnel(
    conn,
    parsedOrigin.host,
    parsedOrigin.port,
    !discovery,
  );
  const ticketsCmd = `${hermesCmd} --profile ${isSafeSegment(targetProfile) ? targetProfile : "default"} gateway tickets --serve --json`;
  const tickets = new SshTicketChannel(conn, ticketsCmd, endpoint.instanceId);
  try {
    await tickets.waitReady();
  } catch (err) {
    tickets.close();
    tunnel.close();
    throw err;
  }
  return {
    kind: "ssh",
    conn,
    hermesCmd,
    endpoint,
    tunnel,
    tickets,
    baseUrl: `http://127.0.0.1:${tunnel.localPort}`,
  };
}

async function resolveDesktopConnection(
  hermesRootDir: string,
  connectionId: string,
): Promise<HermesDesktopConnection> {
  const conn = await findHermesDesktopConnection(hermesRootDir, connectionId);
  if (!conn) {
    throw new Error(
      `Hermes Desktop connection "${connectionId}" was not found in gateway-connections.json.`,
    );
  }
  return conn;
}

/** Open a connection state; `discovery` keeps it read-only (no start, no `-R`). */
async function buildConnectionState(
  conn: HermesDesktopConnection,
  profileHint?: string,
  discovery = false,
): Promise<LiveConnectionState> {
  return conn.kind === "ssh"
    ? await connectSsh(conn, profileHint, { discovery })
    : { kind: "remote", conn, baseUrl: conn.url };
}

/** Close one state's own processes/tunnels (used for a scan-opened connection). */
function closeConnectionState(state: LiveConnectionState): void {
  if (state.kind === "ssh") {
    state.tickets.close();
    state.tunnel.close();
  }
}

async function ensureLiveConnection(
  hermesRootDir: string,
  connectionId: string,
  profileHint?: string,
): Promise<LiveConnectionState> {
  const key = liveKey(connectionId, profileHint);
  const cached = liveConnections.get(key);
  if (cached && isLiveStateHealthy(cached)) {
    return cached;
  }
  if (cached) {
    teardownConnection(connectionId, profileHint);
  }
  const inFlight = connectingPromises.get(key);
  if (inFlight) return inFlight;

  const task = (async () => {
    const conn = await resolveDesktopConnection(hermesRootDir, connectionId);
    const state = await buildConnectionState(conn, profileHint);
    liveConnections.set(key, state);
    return state;
  })().finally(() => {
    connectingPromises.delete(key);
  });

  connectingPromises.set(key, task);
  return task;
}

async function remoteRestFetch(
  state: LiveConnectionState,
  pathname: string,
  opts: {
    profile?: string | null;
    method?: string;
    body?: unknown;
    timeoutMs?: number;
  } = {},
): Promise<Response> {
  const cleanBase = state.baseUrl.replace(/\/$/, "");
  const headers = new Headers();
  let binding: SecretBinding | null = null;
  if (state.kind === "ssh") {
    binding = {
      boundEndpoint: cleanBase,
      headerName: "X-Hermes-Gateway-Ticket",
      headerPrefix: "",
      resolveSecret: () => state.tickets.mint("native-http", opts.profile ?? null),
    };
  } else {
    if (state.conn.token) {
      binding = {
        boundEndpoint: cleanBase,
        headerName: "X-Hermes-Session-Token",
        headerPrefix: "",
        resolveSecret: () => state.conn.token ?? null,
      };
    }
    for (const [key, value] of Object.entries(state.conn.headers)) {
      headers.set(key, value);
    }
  }
  let body: string | undefined;
  if (opts.body !== undefined) {
    headers.set("Content-Type", "application/json");
    body = JSON.stringify(opts.body);
  }
  const url = `${cleanBase}${pathname}`;
  return secretFetch({
    url,
    endpointBase: cleanBase,
    binding,
    init: {
      method: opts.method ?? "GET",
      headers,
      ...(body !== undefined ? { body } : {}),
    },
    timeoutMs: opts.timeoutMs ?? REST_TIMEOUT_MS,
  });
}

function withProfileQuery(pathname: string, profile: string): string {
  const sep = pathname.includes("?") ? "&" : "?";
  return `${pathname}${sep}profile=${encodeURIComponent(profile)}`;
}

// ── Public discovery & lifecycle API ───────────────────────────────────────

async function probeConnectionProfiles(
  hermesRootDir: string,
  conn: HermesDesktopConnection,
): Promise<RemoteDiscoveredProfile[]> {
  // A scan is a read. A connection that is already live (this vault's active
  // agent) is reused as-is; anything the scan has to open itself runs without
  // `--start` and without the Invite-door reverse tunnel, and is torn down
  // before returning — so a saved machine the operator never added gets no
  // started gateway and no persistent tunnel into the local MCP door.
  const cached = findLiveConnection(conn.id);
  const reuse = cached !== null;
  let own: LiveConnectionState | null = null;
  try {
    let state: LiveConnectionState;
    if (reuse && cached) {
      state = cached;
    } else {
      own = await buildConnectionState(conn, conn.remoteProfile, true);
      state = own;
    }
    const res = await remoteRestFetch(state, "/api/profiles", {
      timeoutMs: DISCOVER_TIMEOUT_MS,
    });
    if (!res.ok) {
      throw new Error(`${conn.label} returned HTTP ${res.status} for /api/profiles.`);
    }
    const payload = (await res.json()) as {
      profiles?: unknown[];
    };
    const rows = Array.isArray(payload?.profiles) ? payload.profiles : [];
    const out: RemoteDiscoveredProfile[] = [];
    const seen = new Set<string>();
    for (const item of rows) {
      if (!item || typeof item !== "object") continue;
      const row = item as Record<string, unknown>;
      const name = typeof row.name === "string" ? row.name.trim() : "";
      if (!name || !isSafeSegment(name) || seen.has(name)) continue;
      seen.add(name);
      const displayName =
        typeof row.display_name === "string" &&
        row.display_name.trim() &&
        row.display_name_from_machine !== true
          ? row.display_name.trim()
          : null;
      out.push({
        ref: formatRemoteProfileRef(conn.id, name),
        profile: name,
        displayName,
        connectionId: conn.id,
        connectionLabel: conn.label,
        connectionKind: conn.kind,
        ...(conn.kind === "ssh" ? { host: conn.host } : { url: conn.url }),
        isDefault: name === "default",
        hasSoul: Boolean(row.has_soul ?? row.soul_set ?? false),
        hasConfig: true,
        hasAvatar: Boolean(row.has_avatar),
      });
    }
    // If the gateway returned an empty profiles array, at least offer `default`
    // (or the connection's pinned `remoteProfile`) so the user can bind it.
    if (out.length === 0) {
      const fallback = conn.remoteProfile || "default";
      out.push({
        ref: formatRemoteProfileRef(conn.id, fallback),
        profile: fallback,
        displayName: null,
        connectionId: conn.id,
        connectionLabel: conn.label,
        connectionKind: conn.kind,
        ...(conn.kind === "ssh" ? { host: conn.host } : { url: conn.url }),
        isDefault: fallback === "default",
        hasSoul: false,
        hasConfig: true,
        hasAvatar: false,
      });
    }
    return out;
  } finally {
    if (own) closeConnectionState(own);
  }
}

/**
 * Discover Hermes profiles across all supported remote connections saved in
 * Hermes Desktop's `gateway-connections.json`. One unreachable machine never
 * fails the others: its error is returned in `connectionErrors`.
 */
export async function discoverRemoteHermesProfiles(
  hermesRootDir: string,
): Promise<RemoteDiscoveryResult> {
  const { connections } = await loadHermesDesktopConnections(hermesRootDir);
  if (connections.length === 0) {
    return { profiles: [], connectionErrors: [] };
  }
  const settled = await Promise.all(
    connections.map(async (conn) => {
      try {
        const profiles = await probeConnectionProfiles(hermesRootDir, conn);
        return { ok: true as const, profiles };
      } catch (err) {
        teardownConnection(conn.id);
        return {
          ok: false as const,
          error: {
            connectionId: conn.id,
            label: conn.label,
            error: err instanceof Error ? err.message : String(err),
          },
        };
      }
    }),
  );
  const profiles: RemoteDiscoveredProfile[] = [];
  const connectionErrors: { connectionId: string; label: string; error: string }[] = [];
  for (const item of settled) {
    if (item.ok) profiles.push(...item.profiles);
    else connectionErrors.push(item.error);
  }
  return { profiles, connectionErrors };
}

/** Ensure a remote connection is up and ready to serve `profile`. */
export async function remoteEnsureProfile(
  hermesRootDir: string,
  connectionId: string,
  profile: string,
): Promise<RemoteReadyInfo> {
  const state = await ensureLiveConnection(hermesRootDir, connectionId, profile);
  if (state.kind === "ssh") {
    return {
      connectionId,
      connectionLabel: state.conn.label,
      connectionKind: "ssh",
      profile,
      baseUrl: state.baseUrl,
      port: state.tunnel.localPort,
      host: state.conn.host,
      mcpReversePort: state.tunnel.mcpReversePort,
      ...(state.tunnel.mcpReverseWarning
        ? { mcpReverseWarning: state.tunnel.mcpReverseWarning }
        : {}),
    };
  }
  // Verify the direct remote URL is reachable before declaring ready.
  const res = await remoteRestFetch(state, "/api/profiles", {
    timeoutMs: DISCOVER_TIMEOUT_MS,
  });
  if (!res.ok) {
    throw new Error(
      `Remote Hermes at ${state.conn.label} answered HTTP ${res.status}.`,
    );
  }
  const parsed = new URL(state.baseUrl);
  const port = parsed.port
    ? Number.parseInt(parsed.port, 10)
    : parsed.protocol === "https:"
      ? 443
      : 80;
  return {
    connectionId,
    connectionLabel: state.conn.label,
    connectionKind: "remote",
    profile,
    baseUrl: state.baseUrl,
    port,
    url: state.baseUrl,
    mcpReversePort: null,
  };
}

/**
 * Provision (or refresh) the `lifequest` HTTP MCP server entry on a remote SSH
 * Hermes profile, pointing at the active SSH reverse-tunnel loopback port with
 * that agent's dedicated scoped bearer token (never the vault's master companion
 * token).
 */
export async function provisionRemoteMcpServer(
  hermesRootDir: string,
  connectionId: string,
  profile: string,
  bearerToken: string,
): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  try {
    const state = await ensureLiveConnection(hermesRootDir, connectionId, profile);
    if (state.kind !== "ssh") {
      return {
        ok: false,
        error: "Auto reverse-tunnel MCP is only available for SSH connections.",
      };
    }
    const reversePort = state.tunnel.mcpReversePort;
    if (!reversePort) {
      return {
        ok: false,
        error:
          state.tunnel.mcpReverseWarning ??
          "No active SSH reverse tunnel port is available for LifeQuest MCP.",
      };
    }
    const mcpUrl = `http://127.0.0.1:${reversePort}/mcp`;
    // Remove any existing `lifequest` entry first so re-provisioning on a new
    // reverse port replaces the stale URL cleanly without hitting HTTP 409.
    await remoteRestFetch(
      state,
      withProfileQuery("/api/mcp/servers/lifequest", profile),
      { profile, method: "DELETE" },
    ).catch(() => null);

    const createRes = await remoteRestFetch(
      state,
      withProfileQuery("/api/mcp/servers", profile),
      {
        profile,
        method: "POST",
        body: {
          name: "lifequest",
          url: mcpUrl,
          auth: "header",
          bearer_token: bearerToken,
          profile,
        },
      },
    );
    if (!createRes.ok) {
      const detail = (await createRes.text().catch(() => "")).trim();
      return {
        ok: false,
        error:
          detail ||
          `Could not register LifeQuest MCP on ${state.conn.label} (${createRes.status}).`,
      };
    }
    // Synchronously reload MCP on the remote gateway over WS so the newly
    // registered reverse-tunnel URL is mounted BEFORE the first chat turn runs.
    // Waiting here avoids racing ahead of Hermes's background config watcher
    // (which otherwise leaves the first turn with zero LifeQuest tools).
    let reloaded = false;
    try {
      const ws = await getRemoteWs(hermesRootDir, connectionId, profile);
      await ws.reloadMcp();
      reloaded = true;
    } catch {
      reloaded = false;
    }
    if (!reloaded) {
      // Fallback for older gateways that lack WS `reload.mcp`: nudge the HTTP
      // probe endpoint best-effort.
      await remoteRestFetch(
        state,
        withProfileQuery("/api/mcp/servers/lifequest/test?refresh=true", profile),
        { profile, method: "POST", timeoutMs: 15_000 },
      ).catch(() => null);
    }
    return { ok: true, url: mcpUrl };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/** Best-effort removal of the `lifequest` MCP server from a remote SSH profile. */
export async function removeRemoteMcpServer(
  hermesRootDir: string,
  connectionId: string,
  profile: string,
): Promise<void> {
  const cached = liveConnections.get(connectionId);
  if (!cached || cached.kind !== "ssh" || !isLiveStateHealthy(cached)) return;
  try {
    await remoteRestFetch(
      cached,
      withProfileQuery("/api/mcp/servers/lifequest", profile),
      { profile, method: "DELETE", timeoutMs: 8_000 },
    );
  } catch {
    /* best effort */
  }
}

// ── Remote WebSocket client (`hermes-gateway-v1`) ──────────────────────────

async function getRemoteWs(
  hermesRootDir: string,
  connectionId: string,
  profile: string,
): Promise<GatewayContinuation> {
  const key = wsKey(connectionId, profile);
  const state = await ensureLiveConnection(hermesRootDir, connectionId, profile);
  // Read the client after ensure: a stale tunnel is torn down (and its sockets
  // closed) inside ensure, so a socket fetched before it would be dead.
  const existing = wsClients.get(key);
  if (existing) return existing;

  const endpoint: GatewayEndpoint =
    state.kind === "ssh"
      ? {
          apiOrigin: state.baseUrl,
          instanceId: state.endpoint.instanceId,
          profileId: state.endpoint.profileId,
          profileName: profile,
          capabilities: state.endpoint.capabilities,
          controlHome: "",
        }
      : {
          apiOrigin: state.baseUrl,
          instanceId: connectionId,
          profileId: profile,
          profileName: profile,
          capabilities: ["session-authority-v1"],
          controlHome: "",
        };

  const client =
    state.kind === "ssh"
      ? new GatewayContinuation(endpoint, () =>
          state.tickets.mint("interactive"),
        )
      : new GatewayContinuation(
          endpoint,
          async () => state.conn.token,
          {
            buildDial: () =>
              // Route the direct-token WS handshake through the same single
              // dial gate (`buildSecretWebSocketDial`), so scheme, origin, and
              // endpoint binding are enforced before the session token is read.
              buildSecretWebSocketDial({
                baseUrl: state.baseUrl,
                pathname: "/api/ws",
                boundEndpoint: state.baseUrl,
                subprotocols: [WS_PROTOCOL],
                resolveSecret: () => state.conn.token || null,
                credentialMode: { kind: "query-param", name: "token" },
              }),
          },
        );

  wsClients.set(key, client);
  return client;
}

// ── Sessions, Models, Chat over Remote Transport ───────────────────────────

export async function remoteSessionsList(
  hermesRootDir: string,
  connectionId: string,
  profile: string,
  options: { includeArchived?: boolean } = {},
): Promise<{ ok: true; value: HermesSession[] } | { ok: false; error: string }> {
  try {
    const state = await ensureLiveConnection(hermesRootDir, connectionId, profile);
    const archivedParam = options.includeArchived ? "include" : "exclude";
    // Hermes' native gateway API validates `limit <= 100` (422 otherwise) and
    // supports `order=recent` so the latest active chats stay on page one.
    const res = await remoteRestFetch(
      state,
      withProfileQuery(
        `/api/sessions?limit=100&order=recent&archived=${archivedParam}`,
        profile,
      ),
      { profile },
    );
    if (!res.ok) {
      return { ok: false, error: `Remote sessions list failed (${res.status}).` };
    }
    const rows = sessionsFromPayload(await res.json(), {
      includeArchived: options.includeArchived === true,
    });
    return { ok: true, value: rows };
  } catch (err) {
    teardownConnection(connectionId, profile);
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function remoteSessionCreate(
  hermesRootDir: string,
  connectionId: string,
  profile: string,
  title: string,
): Promise<{ ok: true; value: HermesSession } | { ok: false; error: string }> {
  try {
    const ws = await getRemoteWs(hermesRootDir, connectionId, profile);
    const reply = await ws.createSession(title);
    const created = createdSessionFromPayload(reply, title.trim());
    if (!created) {
      return { ok: false, error: "Remote gateway created a session with no id." };
    }
    return { ok: true, value: created };
  } catch (err) {
    teardownConnection(connectionId, profile);
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function remoteSessionMessages(
  hermesRootDir: string,
  connectionId: string,
  profile: string,
  sessionId: string,
): Promise<{ ok: true; value: TranscriptMessage[] } | { ok: false; error: string }> {
  try {
    const state = await ensureLiveConnection(hermesRootDir, connectionId, profile);
    const res = await remoteRestFetch(
      state,
      withProfileQuery(
        `/api/sessions/${encodeURIComponent(sessionId)}/messages`,
        profile,
      ),
      { profile },
    );
    if (!res.ok) {
      return {
        ok: false,
        error: `Remote session messages failed (${res.status}).`,
      };
    }
    return { ok: true, value: messagesFromPayload(await res.json()) };
  } catch (err) {
    teardownConnection(connectionId, profile);
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

type RemoteSessionMutationSnapshot = {
  exists: boolean;
  runtimeRevision: number;
  runtimeGeneration: number | null;
};

/**
 * Fetch the authoritative revision/generation fence for a remote session before
 * sending a fenced `PATCH` or `DELETE`. Hermes `>= 0.22.3` rejects unfenced
 * session mutations with HTTP 409 (`CLIENT_UPGRADE_REQUIRED`), while older
 * backends have no `/mutation-snapshot` route (404/405) and accept unfenced
 * requests directly.
 */
async function readRemoteSessionMutationSnapshot(
  state: LiveConnectionState,
  profile: string,
  sessionId: string,
): Promise<
  | { supported: true; snapshot: RemoteSessionMutationSnapshot }
  | { supported: false }
> {
  const res = await remoteRestFetch(
    state,
    withProfileQuery(
      `/api/sessions/${encodeURIComponent(sessionId)}/mutation-snapshot`,
      profile,
    ),
    { profile },
  );
  if (res.status === 404 || res.status === 405) {
    return { supported: false };
  }
  if (!res.ok) {
    const detail = await readRemoteErrorDetail(res);
    throw new Error(
      detail
        ? `Remote session snapshot failed (${res.status}: ${detail}).`
        : `Remote session snapshot failed (${res.status}).`,
    );
  }
  const data = (await res.json()) as Record<string, unknown>;
  const runtimeRevision =
    typeof data.runtime_revision === "number" &&
    Number.isFinite(data.runtime_revision)
      ? data.runtime_revision
      : 0;
  const runtimeGeneration =
    typeof data.runtime_generation === "number" &&
    Number.isFinite(data.runtime_generation)
      ? data.runtime_generation
      : null;
  return {
    supported: true,
    snapshot: {
      exists: data.exists !== false,
      runtimeRevision,
      runtimeGeneration,
    },
  };
}

async function readRemoteErrorDetail(res: Response): Promise<string> {
  try {
    const text = (await res.text()).trim();
    if (!text) return "";
    try {
      const parsed = JSON.parse(text) as { detail?: unknown; error?: unknown };
      if (typeof parsed.detail === "string" && parsed.detail.trim()) {
        return parsed.detail.trim();
      }
      if (typeof parsed.error === "string" && parsed.error.trim()) {
        return parsed.error.trim();
      }
    } catch {
      /* plain text body */
    }
    return text.slice(0, 160);
  } catch {
    return "";
  }
}

function isRetryableFenceConflict(status: number, detail: string): boolean {
  return (
    status === 409 &&
    (detail === "revision_conflict" || detail === "stale_generation")
  );
}

export async function remoteSessionPatch(
  hermesRootDir: string,
  connectionId: string,
  profile: string,
  sessionId: string,
  patch: { title?: string; pinned?: boolean; archived?: boolean },
): Promise<{ ok: true; value: HermesSession } | { ok: false; error: string }> {
  try {
    const state = await ensureLiveConnection(hermesRootDir, connectionId, profile);
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const fence = await readRemoteSessionMutationSnapshot(
        state,
        profile,
        sessionId,
      );
      const body: Record<string, unknown> = { profile };
      if (patch.title !== undefined) body.title = patch.title;
      if (patch.pinned !== undefined) body.pinned = patch.pinned;
      if (patch.archived !== undefined) body.archived = patch.archived;
      if (fence.supported) {
        body.request_id = crypto.randomUUID();
        body.expected_revision = fence.snapshot.runtimeRevision;
        if (fence.snapshot.runtimeGeneration !== null) {
          body.expected_generation = fence.snapshot.runtimeGeneration;
        }
      }
      const res = await remoteRestFetch(
        state,
        withProfileQuery(`/api/sessions/${encodeURIComponent(sessionId)}`, profile),
        { profile, method: "PATCH", body },
      );
      if (res.ok) {
        const updated = sessionFromPayload(await res.json());
        if (!updated) {
          return {
            ok: false,
            error: "Remote session update returned an unusable row.",
          };
        }
        return { ok: true, value: updated };
      }
      const detail = await readRemoteErrorDetail(res);
      if (attempt === 0 && isRetryableFenceConflict(res.status, detail)) {
        continue;
      }
      return {
        ok: false,
        error: detail
          ? `Remote session update failed (${res.status}: ${detail}).`
          : `Remote session update failed (${res.status}).`,
      };
    }
    return { ok: false, error: "Remote session update failed (409)." };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function remoteSessionDelete(
  hermesRootDir: string,
  connectionId: string,
  profile: string,
  sessionId: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const state = await ensureLiveConnection(hermesRootDir, connectionId, profile);
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const fence = await readRemoteSessionMutationSnapshot(
        state,
        profile,
        sessionId,
      );
      if (fence.supported && !fence.snapshot.exists) {
        return { ok: true };
      }
      const params = new URLSearchParams();
      if (profile && profile !== "default") params.set("profile", profile);
      if (fence.supported) {
        params.set("request_id", crypto.randomUUID());
        params.set("expected_revision", String(fence.snapshot.runtimeRevision));
        if (fence.snapshot.runtimeGeneration !== null) {
          params.set(
            "expected_generation",
            String(fence.snapshot.runtimeGeneration),
          );
        }
      }
      const query = params.toString();
      const target = `/api/sessions/${encodeURIComponent(sessionId)}${query ? `?${query}` : ""}`;
      const res = await remoteRestFetch(state, target, {
        profile,
        method: "DELETE",
      });
      if (res.ok || res.status === 404) {
        return { ok: true };
      }
      const detail = await readRemoteErrorDetail(res);
      if (attempt === 0 && isRetryableFenceConflict(res.status, detail)) {
        continue;
      }
      return {
        ok: false,
        error: detail
          ? `Remote session delete failed (${res.status}: ${detail}).`
          : `Remote session delete failed (${res.status}).`,
      };
    }
    return { ok: false, error: "Remote session delete failed (409)." };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function remoteModelOptions(
  hermesRootDir: string,
  connectionId: string,
  profile: string,
): Promise<
  { ok: true; value: CompanionModelCatalog } | { ok: false; error: string }
> {
  try {
    const state = await ensureLiveConnection(hermesRootDir, connectionId, profile);
    const res = await remoteRestFetch(
      state,
      withProfileQuery("/api/model/options", profile),
      { profile },
    );
    if (!res.ok) {
      return { ok: false, error: `Remote model options failed (${res.status}).` };
    }
    const catalog = modelCatalogFromPayload(await res.json());
    if (!catalog) {
      return { ok: false, error: "Remote model catalog listed no models." };
    }
    return { ok: true, value: catalog };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function remoteChatStream(
  hermesRootDir: string,
  connectionId: string,
  profile: string,
  sessionId: string,
  input: string,
  ctx: CompanionInstructionsInput,
  onEvent: (evt: ChatStreamEvent) => void,
): Promise<ChatStreamOutcome> {
  const instructions = buildInstructions(ctx, "hermes-remote").trim();
  const promptText = instructions ? `${instructions}\n\n${input}` : input;
  const runOnce = async (): Promise<void> => {
    const ws = await getRemoteWs(hermesRootDir, connectionId, profile);
    await ws.submit({
      sessionId,
      text: promptText,
      runId: `remote_ws_${crypto.randomUUID()}`,
      submissionId: crypto.randomUUID(),
      onEvent,
    });
  };
  try {
    await runOnce();
    return { ok: true, settlesOnStream: true };
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    const retryable = /ticket|closed|did not answer|refused the connection|instance/i.test(
      detail,
    );
    teardownConnection(connectionId, profile);
    if (retryable) {
      try {
        await runOnce();
        return { ok: true, settlesOnStream: true };
      } catch (again) {
        teardownConnection(connectionId, profile);
        return {
          ok: false,
          error: again instanceof Error ? again.message : String(again),
        };
      }
    }
    return { ok: false, error: detail };
  }
}

export function remoteOwnsRun(runId: string): boolean {
  for (const client of wsClients.values()) {
    if (client.ownsRun(runId)) return true;
  }
  return false;
}

export async function remoteRunStop(runId: string): Promise<boolean> {
  for (const client of wsClients.values()) {
    if (client.ownsRun(runId)) {
      return client.interruptRun(runId);
    }
  }
  return false;
}

export async function remoteRunSteer(
  runId: string,
  text: string,
): Promise<boolean> {
  for (const client of wsClients.values()) {
    if (client.ownsRun(runId)) {
      return client.steerRun(runId, text);
    }
  }
  return false;
}

export function remoteAnswerApproval(
  runId: string,
  requestId: string,
  allow: boolean,
): boolean {
  for (const client of wsClients.values()) {
    if (client.ownsRun(runId)) {
      return client.answerApproval(runId, requestId, allow);
    }
  }
  return false;
}

/**
 * Ask every currently connected remote Hermes gateway WS client to reload its
 * MCP tool manifest (best-effort). Called when a ConnectedAgent grant changes
 * (e.g. toggling Write on or editing assigned areas) so the remote agent sees
 * the updated tool list on its next turn instead of waiting for manifest TTL.
 */
export async function reloadActiveRemoteMcpConnections(): Promise<void> {
  const clients = [...wsClients.values()];
  if (clients.length === 0) return;
  await Promise.all(clients.map((client) => client.reloadMcp().catch(() => null)));
}

/** Close every active remote tunnel, ticket channel and WS socket (on app quit). */
export function shutdownAllRemoteConnections(): void {
  for (const client of wsClients.values()) {
    client.close();
  }
  wsClients.clear();
  for (const [key, state] of liveConnections) {
    liveConnections.delete(key);
    if (state.kind === "ssh") {
      state.tickets.close();
      state.tunnel.close();
    }
  }
}
