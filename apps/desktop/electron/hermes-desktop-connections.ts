/**
 * Read-only reader for Hermes Desktop's shared saved-connections registry:
 *   `<hermesRoot>/gateway-connections.json`
 *
 * Hermes Desktop and the Hermes Webapp share this file (`gateway-connections-store.ts`,
 * `hermes_cli/gateway_connections.py`). LifeQuest NEVER writes to it: Hermes Desktop
 * stays the single source of truth for remote machine configuration, and LifeQuest
 * piggybacks on the saved `ssh` and token-authenticated `remote` entries.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { isSafeSegment } from "../shared/hermes-profile-ref.ts";
import { secretEndpointRefusal } from "./secret-transport.ts";

export const GATEWAY_CONNECTIONS_FILENAME = "gateway-connections.json";

export type HermesSshConnection = {
  id: string;
  kind: "ssh";
  label: string;
  host: string;
  user?: string;
  port: number;
  keyPath?: string;
  remoteHermesPath?: string;
  remoteProfile?: string;
};

export type HermesTokenRemoteConnection = {
  id: string;
  kind: "remote";
  label: string;
  url: string;
  token: string;
  headers: Record<string, string>;
  remoteProfile?: string;
};

export type HermesDesktopConnection =
  | HermesSshConnection
  | HermesTokenRemoteConnection;

export type SkippedDesktopConnection = {
  id: string;
  label: string;
  kind: string;
  reason: string;
};

export type LoadedDesktopConnections = {
  connections: HermesDesktopConnection[];
  skipped: SkippedDesktopConnection[];
};

// Control chars are rejected on every SSH field before it ever reaches `ssh`.
// eslint-disable-next-line no-control-regex
const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;
const HOSTNAME_RE = /^[A-Za-z0-9._-]+$/;
const IPV6_RE = /^[0-9A-Fa-f:.]+(?:%[A-Za-z0-9._-]+)?$/;

function unwrapPlainSecret(
  envelope: unknown,
): { ok: true; value: string } | { ok: false; reason: string } {
  if (envelope === null || envelope === undefined) {
    return { ok: true, value: "" };
  }
  if (typeof envelope === "string") {
    return { ok: true, value: envelope.trim() };
  }
  if (typeof envelope !== "object") {
    return { ok: false, reason: "Unreadable credential envelope." };
  }
  const obj = envelope as { encoding?: unknown; value?: unknown };
  if (obj.encoding === "plain" && typeof obj.value === "string") {
    return { ok: true, value: obj.value.trim() };
  }
  if (typeof obj.encoding === "string" && obj.encoding !== "plain") {
    return {
      ok: false,
      reason: `Credential is encrypted (${obj.encoding}) and can only be opened by Hermes Desktop.`,
    };
  }
  return { ok: false, reason: "Unrecognized credential format." };
}

function normalizeRemoteUrl(raw: unknown): string | null {
  let value = typeof raw === "string" ? raw.trim() : "";
  if (!value) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) {
    value = `http://${value}`;
  }
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    if (parsed.username || parsed.password) return null;
    parsed.hash = "";
    parsed.search = "";
    parsed.pathname = parsed.pathname.replace(/\/+$/, "");
    return parsed.toString().replace(/\/+$/, "");
  } catch {
    return null;
  }
}

function isValidSshHost(host: string): boolean {
  if (!host || host.startsWith("-") || CONTROL_CHAR_RE.test(host) || /\s/.test(host)) {
    return false;
  }
  if (host.includes(",")) return false;
  if (host.includes(":")) {
    const colons = (host.match(/:/g) ?? []).length;
    return colons >= 2 && IPV6_RE.test(host);
  }
  return HOSTNAME_RE.test(host);
}

function isValidSshUser(user: string): boolean {
  if (!user) return true;
  if (user.startsWith("-") || CONTROL_CHAR_RE.test(user) || /[\s@]/.test(user)) {
    return false;
  }
  return true;
}

function isValidSshPath(value: string): boolean {
  if (!value) return true;
  if (value.startsWith("-") || CONTROL_CHAR_RE.test(value)) return false;
  return true;
}

function parseSshEntry(
  raw: Record<string, unknown>,
  id: string,
  label: string,
): { connection?: HermesSshConnection; skipReason?: string } {
  const host = typeof raw.host === "string" ? raw.host.trim() : "";
  const user = typeof raw.user === "string" ? raw.user.trim() : "";
  const portRaw = raw.port === undefined || raw.port === null || raw.port === ""
    ? 22
    : Number(raw.port);
  const keyPath = typeof raw.keyPath === "string" ? raw.keyPath.trim() : "";
  const remoteHermesPath =
    typeof raw.remoteHermesPath === "string" ? raw.remoteHermesPath.trim() : "";
  const remoteProfile =
    typeof raw.remoteProfile === "string" ? raw.remoteProfile.trim() : "";

  if (!isValidSshHost(host)) {
    return { skipReason: "Invalid SSH host in Hermes Desktop connection." };
  }
  if (!isValidSshUser(user)) {
    return { skipReason: "Invalid SSH user in Hermes Desktop connection." };
  }
  if (!Number.isInteger(portRaw) || portRaw < 1 || portRaw > 65535) {
    return { skipReason: "Invalid SSH port in Hermes Desktop connection." };
  }
  if (!isValidSshPath(keyPath)) {
    return { skipReason: "Invalid SSH key path in Hermes Desktop connection." };
  }
  if (!isValidSshPath(remoteHermesPath)) {
    return { skipReason: "Invalid remote Hermes path in Hermes Desktop connection." };
  }
  if (remoteProfile && !isSafeSegment(remoteProfile)) {
    return { skipReason: "Invalid remote profile name in Hermes Desktop connection." };
  }

  return {
    connection: {
      id,
      kind: "ssh",
      label,
      host,
      ...(user ? { user } : {}),
      port: portRaw,
      ...(keyPath ? { keyPath } : {}),
      ...(remoteHermesPath ? { remoteHermesPath } : {}),
      ...(remoteProfile ? { remoteProfile } : {}),
    },
  };
}

function parseRemoteEntry(
  raw: Record<string, unknown>,
  id: string,
  label: string,
): { connection?: HermesTokenRemoteConnection; skipReason?: string } {
  const authMode = typeof raw.authMode === "string" ? raw.authMode.trim().toLowerCase() : "token";
  if (authMode === "oauth") {
    return {
      skipReason: "OAuth remote connections are not supported yet (use SSH or token auth).",
    };
  }
  const url = normalizeRemoteUrl(raw.url);
  if (!url) {
    return { skipReason: "Missing or invalid remote gateway URL." };
  }
  // The stored session token rides every request and the WebSocket URL, so a
  // plain-http remote host would carry it in clear text. Same single dial gate
  // as every other credential (`secret-transport.ts`, LAWS/SECRETS §3): skip
  // the entry instead of connecting — http is only for this machine or LAN.
  const urlRefusal = secretEndpointRefusal(url);
  if (urlRefusal) {
    return { skipReason: urlRefusal };
  }
  const tokenRes = unwrapPlainSecret(raw.token);
  if (!tokenRes.ok) {
    return { skipReason: tokenRes.reason };
  }
  const headers: Record<string, string> = {};
  if (raw.headers && typeof raw.headers === "object" && !Array.isArray(raw.headers)) {
    for (const [name, envelope] of Object.entries(raw.headers as Record<string, unknown>)) {
      const cleanName = name.trim();
      if (!cleanName || CONTROL_CHAR_RE.test(cleanName)) continue;
      const unwrapped = unwrapPlainSecret(envelope);
      if (!unwrapped.ok) {
        return { skipReason: unwrapped.reason };
      }
      if (unwrapped.value) headers[cleanName] = unwrapped.value;
    }
  }
  const remoteProfile =
    typeof raw.remoteProfile === "string" ? raw.remoteProfile.trim() : "";
  if (remoteProfile && !isSafeSegment(remoteProfile)) {
    return { skipReason: "Invalid remote profile name in Hermes Desktop connection." };
  }

  return {
    connection: {
      id,
      kind: "remote",
      label,
      url,
      token: tokenRes.value,
      headers,
      ...(remoteProfile ? { remoteProfile } : {}),
    },
  };
}

/**
 * Parse raw `gateway-connections.json` text into supported connections.
 * Pure helper so tests and callers do not need filesystem plumbing.
 */
export function parseGatewayConnectionsJson(
  rawText: string,
): LoadedDesktopConnections {
  let doc: unknown;
  try {
    doc = JSON.parse(rawText.replace(/^\uFEFF/, ""));
  } catch {
    return { connections: [], skipped: [] };
  }
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) {
    return { connections: [], skipped: [] };
  }
  const list = (doc as { connections?: unknown }).connections;
  if (!Array.isArray(list)) {
    return { connections: [], skipped: [] };
  }

  const connections: HermesDesktopConnection[] = [];
  const skipped: SkippedDesktopConnection[] = [];
  const seen = new Set<string>();

  for (const item of list) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const raw = item as Record<string, unknown>;
    const kind = typeof raw.kind === "string" ? raw.kind.trim().toLowerCase() : "";
    const id = typeof raw.id === "string" ? raw.id.trim() : "";
    const label =
      typeof raw.label === "string" && raw.label.trim() ? raw.label.trim() : id;

    if (kind === "local" || id === "local") continue;
    if (!id || !isSafeSegment(id) || seen.has(id)) continue;
    seen.add(id);

    if (kind === "ssh") {
      const parsed = parseSshEntry(raw, id, label);
      if (parsed.connection) connections.push(parsed.connection);
      else if (parsed.skipReason) {
        skipped.push({ id, label, kind, reason: parsed.skipReason });
      }
      continue;
    }

    if (kind === "remote") {
      const parsed = parseRemoteEntry(raw, id, label);
      if (parsed.connection) connections.push(parsed.connection);
      else if (parsed.skipReason) {
        skipped.push({ id, label, kind, reason: parsed.skipReason });
      }
      continue;
    }

    skipped.push({
      id,
      label,
      kind: kind || "unknown",
      reason:
        kind === "cloud"
          ? "Hermes Cloud connections are not supported yet."
          : `Unsupported connection type (${kind || "unknown"}).`,
    });
  }

  return { connections, skipped };
}

/**
 * Load Hermes Desktop's saved remote connections from `<hermesRoot>/gateway-connections.json`.
 * Missing or unreadable files return an empty list rather than throwing.
 */
export async function loadHermesDesktopConnections(
  hermesRootDir: string,
): Promise<LoadedDesktopConnections> {
  const file = path.join(hermesRootDir, GATEWAY_CONNECTIONS_FILENAME);
  try {
    const raw = await fs.readFile(file, "utf8");
    return parseGatewayConnectionsJson(raw);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      return { connections: [], skipped: [] };
    }
    return { connections: [], skipped: [] };
  }
}

/** Find one saved Hermes Desktop connection by id, or null when absent/unsupported. */
export async function findHermesDesktopConnection(
  hermesRootDir: string,
  connectionId: string,
): Promise<HermesDesktopConnection | null> {
  const { connections } = await loadHermesDesktopConnections(hermesRootDir);
  return connections.find((entry) => entry.id === connectionId) ?? null;
}
