/**
 * Pure, Electron-free registry bridging the Invite MCP door and active SSH
 * reverse-tunnel ports opened by `hermes-remote-transport.ts`.
 *
 * Kept separate from `mcp-server.ts` (which imports `electron`) so both the
 * main process and plain-Node E2E rigs can exercise the real reverse-tunnel
 * host-header allowlist (`DOOR-03`) without stubbing Electron.
 */

type RegisterFn = (port: number) => () => void;

let activeInvitePort: number | null = null;
let registerOnDoor: RegisterFn | null = null;
const activeTunnelPorts = new Set<number>();
const releasers = new Map<number, () => void>();

/** Called by `mcp-server.ts` (or a pairing-door rig) when the Invite door binds or closes. */
export function setActiveInviteDoor(
  port: number | null,
  registerFn: RegisterFn | null = null,
): void {
  for (const release of releasers.values()) {
    try {
      release();
    } catch {
      /* ignore */
    }
  }
  releasers.clear();
  activeInvitePort = port;
  registerOnDoor = registerFn;
  if (registerOnDoor) {
    for (const tunnelPort of activeTunnelPorts) {
      releasers.set(tunnelPort, registerOnDoor(tunnelPort));
    }
  }
}

/** The currently listening Invite MCP door port, or null when closed. */
export function getActiveInviteDoorPort(): number | null {
  return activeInvitePort;
}

/**
 * Register a remote SSH reverse-tunnel loopback port on the Invite MCP door
 * while that tunnel is open. Returns an unsubscribe callback.
 */
export function registerInviteTunnelPort(port: number): () => void {
  if (!Number.isInteger(port) || port < 1 || port > 65535) return () => {};
  activeTunnelPorts.add(port);
  if (registerOnDoor && !releasers.has(port)) {
    releasers.set(port, registerOnDoor(port));
  }
  return () => {
    activeTunnelPorts.delete(port);
    const release = releasers.get(port);
    if (release) {
      releasers.delete(port);
      release();
    }
  };
}
