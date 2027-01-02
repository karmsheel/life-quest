/**
 * Where the adapter transport dials.
 *
 * The transport (KAR-59) reaches two services by host: Sheets v4 on
 * `sheets.googleapis.com`, Notion v1 on `api.notion.com`. Those hosts were
 * literals inside `adapter-transport.ts`, which meant a sync could only be
 * proven against the real services — an agent could not run one offline, and a
 * rig could not assert what the remote saw.
 *
 * This module is the one place a host lives, and the reason a digital twin can
 * be swapped in: a local server answering the same routes, with the app none
 * the wiser. The defaults are the shipped hosts, and the only caller of
 * `setAdapterBaseUrls` is the E2E seam in `main.ts` — a build where
 * `__LIFEQUEST_E2E_SEAM__` is false has nothing that sets them.
 *
 * Test in: `tests/adapters-twin-e2e.test.ts` (twin server in
 * `e2e/twins/services.mjs`).
 */
import type { AdapterKind } from "@lifequest/vault-core";

declare const __LIFEQUEST_E2E_SEAM__: boolean | undefined;

const E2E_SEAM_COMPILED_IN =
  typeof __LIFEQUEST_E2E_SEAM__ === "boolean" ? __LIFEQUEST_E2E_SEAM__ : true;

export type AdapterBaseUrls = {
  /** Base of the Sheets v4 API: `https://sheets.googleapis.com` shipped. */
  googleSheet: string;
  /** Base of the Notion v1 API: `https://api.notion.com` shipped. */
  notion: string;
  /** Base of the Google Calendar v3 API: `https://www.googleapis.com` shipped. */
  googleCalendar: string;
};

const SHIPPED: AdapterBaseUrls = {
  googleSheet: "https://sheets.googleapis.com",
  notion: "https://api.notion.com",
  googleCalendar: "https://www.googleapis.com",
};

let inForce: AdapterBaseUrls = { ...SHIPPED };

/**
 * Test-only escape hatch for a `url` adapter pointing at a loopback twin.
 *
 * The shipped transport refuses private addresses through `egress.ts`; this
 * flag is flipped only by the E2E seam (dead code in a packaged build) and by
 * an in-process rig, never through IPC or a vault file.
 */
let egressAllowPrivateNetwork = false;

export function adapterEgressAllowPrivateNetwork(): boolean {
  return E2E_SEAM_COMPILED_IN ? egressAllowPrivateNetwork : false;
}

export function setAdapterEgressAllowPrivateNetwork(allowed: boolean): void {
  if (!E2E_SEAM_COMPILED_IN) return;
  egressAllowPrivateNetwork = allowed === true;
}

/**
 * The bases in force. Read at call time, not import time: the seam runs during
 * boot, and a module captured earlier would still hold the shipped hosts.
 */
export function adapterBaseUrls(): AdapterBaseUrls {
  return E2E_SEAM_COMPILED_IN ? inForce : SHIPPED;
}

/**
 * A base URL this transport can dial: absolute, http(s), and without a query or
 * fragment — the route is appended to it. Returns the normalised base (no
 * trailing slash) or `null`, so a typo in a rig's environment is ignored rather
 * than pointed at a half-written host.
 */
function usableBase(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (url.search || url.hash) return null;
    return url.origin + url.pathname.replace(/\/+$/, "");
  } catch {
    return null;
  }
}

/**
 * Point the transport at other bases — a digital twin in tests. Only the values
 * that parse are applied; the rest keep what was in force, so one bad field
 * cannot leave the transport half-configured. Returns the bases now in force.
 */
export function setAdapterBaseUrls(next: {
  googleSheet?: unknown;
  notion?: unknown;
  googleCalendar?: unknown;
}): AdapterBaseUrls {
  if (!E2E_SEAM_COMPILED_IN) return SHIPPED;
  const googleSheet = usableBase(next.googleSheet);
  const notion = usableBase(next.notion);
  const googleCalendar = usableBase(next.googleCalendar);
  inForce = {
    googleSheet: googleSheet ?? inForce.googleSheet,
    notion: notion ?? inForce.notion,
    googleCalendar: googleCalendar ?? inForce.googleCalendar,
  };
  return inForce;
}

/** Back to the shipped hosts. A rig that reuses one process between phases. */
export function resetAdapterBaseUrls(): AdapterBaseUrls {
  if (!E2E_SEAM_COMPILED_IN) return SHIPPED;
  inForce = { ...SHIPPED };
  return inForce;
}

/**
 * The base a kind dials. `url` bindings carry their own full URL in the secret,
 * so they have no base here — `null` means "the binding names the address".
 */
export function adapterBaseUrlOf(kind: AdapterKind): string | null {
  const urls = adapterBaseUrls();
  if (kind === "google-sheet") return urls.googleSheet;
  if (kind === "notion") return urls.notion;
  return null;
}
