/**
 * Identity of a Hermes agent in a LifeQuest vault.
 *
 * Local agents keep their bare profile slug (`"coder"`, `"default"`), which is
 * identical to what every earlier version stored. Remote agents discovered from
 * Hermes Desktop's `gateway-connections.json` use the unambiguous ref
 * `"remote:<connectionId>:<profile>"`. Neither `<connectionId>` nor `<profile>`
 * may contain `:`, `/`, `\\`, or traversal segments, so a ref can never escape
 * a path or collide with a local profile name.
 */

const SAFE_SEGMENT_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const MAX_SEGMENT_LEN = 64;
const REMOTE_PREFIX = "remote:";

export type ParsedHermesProfileRef =
  | { kind: "local"; profile: string }
  | { kind: "remote"; connectionId: string; profile: string };

/** True when a bare profile name or connection id is safe as a single slug. */
export function isSafeSegment(value: string): boolean {
  if (typeof value !== "string") return false;
  if (value.length === 0 || value.length > MAX_SEGMENT_LEN) return false;
  if (value === "." || value === "..") return false;
  return SAFE_SEGMENT_RE.test(value);
}

/** Build the canonical ref for a profile on a saved Hermes Desktop connection. */
export function formatRemoteProfileRef(
  connectionId: string,
  profile: string,
): string {
  return `${REMOTE_PREFIX}${connectionId}:${profile}`;
}

/** Parse a local profile name or `remote:<connectionId>:<profile>` ref. */
export function parseHermesProfileRef(
  raw: string | null | undefined,
): ParsedHermesProfileRef | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith(REMOTE_PREFIX)) {
    const rest = trimmed.slice(REMOTE_PREFIX.length);
    const sep = rest.indexOf(":");
    if (sep <= 0 || rest.indexOf(":", sep + 1) !== -1) return null;
    const connectionId = rest.slice(0, sep);
    const profile = rest.slice(sep + 1);
    if (!isSafeSegment(connectionId) || !isSafeSegment(profile)) return null;
    if (connectionId === "local") return null;
    return { kind: "remote", connectionId, profile };
  }
  if (!isSafeSegment(trimmed)) return null;
  return { kind: "local", profile: trimmed };
}

/** True for either a safe local profile slug or a safe remote profile ref. */
export function isSafeHermesProfileRef(raw: string | null | undefined): boolean {
  return parseHermesProfileRef(raw) !== null;
}

export function isRemoteProfileRef(raw: string | null | undefined): boolean {
  return parseHermesProfileRef(raw)?.kind === "remote";
}

export function profileNameOfRef(raw: string): string {
  const parsed = parseHermesProfileRef(raw);
  return parsed ? parsed.profile : raw;
}

export function connectionIdOfRef(raw: string): string | null {
  const parsed = parseHermesProfileRef(raw);
  return parsed?.kind === "remote" ? parsed.connectionId : null;
}
