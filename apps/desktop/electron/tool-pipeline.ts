/**
 * Single declarative MCP tool pipeline (P3).
 *
 * Every MCP tool in LifeQuest — whether called by the companion or a paired
 * connected agent — passes through ONE ordered 4-stage pipeline driven from
 * ONE `ToolSpec` registry:
 *
 *   1. Authz gate (connected agents only): `toolAllowed(name, grant)` and
 *      `spec.connectedGate`. Runs BEFORE schema validation so a forbidden tool
 *      or ungranted area never leaks parameter requirements or record existence.
 *   2. Declarative schema validation: validates `args` against
 *      `spec.def.parameters` (type, required, enum, items) and returns
 *      `{ error: { code: "MALFORMED", message } }` instead of letting wrong
 *      types reach handlers via unchecked casts.
 *   3. Single handler execution: runs `spec.run(ctx)` inside the vault's fair
 *      RW lane (`withVaultRead` for `access: "read"`, `withVaultWrite` for
 *      `access: "write"`), with a mandatory `ctx.actor` (never read from args)
 *      and `ctx.activeSlug` forced to `null` for connected agents.
 *   4. Connected output projection + write side-effects: applies
 *      `spec.projectConnected` when `grant` is present, and fires write
 *      invalidation (`onExecutedWrite`) ONLY when a mutating tool actually
 *      executed (not when refused at stage 1 or 2).
 */
import fs from "node:fs/promises";
import path from "node:path";
import {
  SCHEMA_VERSION,
  openVault,
  toolAllowed,
  vaultPaths,
  withVaultRead,
  withVaultWrite,
  type Actor as VaultActor,
  type ConnectedGrant,
  type MapToolDef,
  type Result,
  type VaultSnapshot,
} from "@lifequest/vault-core";

/**
 * Lightweight vault gate: verify `lifequest.json` exists, is not a symlink and
 * declares the supported schema version. Cached for 2 s by (root, mtime, size)
 * so a diagnostic tool call does not pay for a full `openVault` snapshot.
 */
const VAULT_MANIFEST_TTL_MS = 2_000;

type CachedManifestCheck = {
  mtimeMs: number;
  size: number;
  verifiedUntil: number;
};

const vaultManifestCache = new Map<string, CachedManifestCheck>();

export type VaultManifestVerification = { ok: true } | { ok: false; error: string };

export async function verifyVaultManifest(root: string): Promise<VaultManifestVerification> {
  const key = path.resolve(root);
  try {
    const manifestPath = vaultPaths(key).lifequestJson;
    const stat = await fs.lstat(manifestPath);
    if (stat.isSymbolicLink()) {
      vaultManifestCache.delete(key);
      return { ok: false, error: `Vault manifest is a symlink: ${manifestPath}` };
    }
    if (!stat.isFile()) {
      vaultManifestCache.delete(key);
      return { ok: false, error: `Vault manifest is not a file: ${manifestPath}` };
    }
    const cached = vaultManifestCache.get(key);
    if (
      cached &&
      cached.mtimeMs === stat.mtimeMs &&
      cached.size === stat.size &&
      Date.now() < cached.verifiedUntil
    ) {
      return { ok: true };
    }
    const raw = await fs.readFile(manifestPath, "utf8");
    const parsed = JSON.parse(raw) as { schemaVersion?: unknown };
    if (parsed.schemaVersion !== SCHEMA_VERSION) {
      vaultManifestCache.delete(key);
      return {
        ok: false,
        error: `Unsupported schemaVersion ${String(parsed.schemaVersion)}; expected ${SCHEMA_VERSION}`,
      };
    }
    vaultManifestCache.set(key, {
      mtimeMs: stat.mtimeMs,
      size: stat.size,
      verifiedUntil: Date.now() + VAULT_MANIFEST_TTL_MS,
    });
    return { ok: true };
  } catch (e) {
    vaultManifestCache.delete(key);
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Drop the cached manifest verification for one vault, or all vaults. */
export function clearToolPipelineVaultCache(root?: string): void {
  if (root === undefined) {
    vaultManifestCache.clear();
    return;
  }
  vaultManifestCache.delete(path.resolve(root));
}

export type ToolAccess = "read" | "write";

/**
 * KAR-70: the exact tool messages a grant refusal uses. Same shape as the HTTP
 * auth failures, so a client reads one refusal vocabulary.
 */
export const GRANT_MESSAGES = {
  NO_GRANT: "No domain or schedule is assigned",
  FORBIDDEN: "Outside this agent's grant",
  NOT_FOUND: "Not found",
} as const;

export function grantRefusal(code: keyof typeof GRANT_MESSAGES): {
  error: { code: keyof typeof GRANT_MESSAGES; message: string };
} {
  return { error: { code, message: GRANT_MESSAGES[code] } };
}

/** True for the `{ error: { ... } }` envelope shared by every tool refusal. */
export function isToolError(value: unknown): boolean {
  if (value === null || typeof value !== "object") return false;
  const err = (value as { error?: unknown }).error;
  return err !== null && typeof err === "object";
}

export interface ToolContext {
  readonly root: string;
  /** Desktop lens for companion; ALWAYS `null` for connected agents. */
  readonly activeSlug: string | null;
  /** Mandatory acting vault actor; never optional, never read from args. */
  readonly actor: VaultActor;
  /** Present only for paired connected agents. */
  readonly grant?: ConnectedGrant;
  /** Validated argument record. */
  readonly args: Record<string, unknown>;
  /** Lazily opens the vault (cached for this call). */
  readonly openVault: () => Promise<Result<VaultSnapshot>>;
}

export interface ConnectedGateContext {
  readonly root: string;
  readonly args: Record<string, unknown>;
  readonly grant: ConnectedGrant;
}

export interface ConnectedProjectContext {
  readonly root: string;
  readonly args: Record<string, unknown>;
  readonly grant: ConnectedGrant;
}

export interface ToolSpec {
  readonly name: string;
  readonly def: MapToolDef;
  /** Single source of truth for RW lane + dashboard change notice. */
  readonly access: ToolAccess;
  /** Default true. Set false for app-profile tools (theme) that work without a vault. */
  readonly needsVault?: boolean;
  /**
   * Top-level fields whose underlying validator intentionally accepts a
   * stringified JSON object (e.g. `spec` on `preview_view` / `save_view`) while
   * still advertising `type: "object"` on `tools/list`.
   */
  readonly acceptStringifiedObjectFields?: readonly string[];
  /** Connected-agent pre-execution gate (runs BEFORE schema validation). */
  readonly connectedGate?: (ctx: ConnectedGateContext) => Promise<unknown | null> | unknown | null;
  /** Single handler shared by companion and connected agents. */
  readonly run: (ctx: ToolContext) => Promise<unknown>;
  /** Connected-agent post-execution projection (runs ONLY when `grant` is present). */
  readonly projectConnected?: (
    result: unknown,
    ctx: ConnectedProjectContext,
  ) => Promise<unknown> | unknown;
}

type JsonSchemaNode = {
  type?: string | string[];
  enum?: unknown[];
  properties?: Record<string, JsonSchemaNode>;
  required?: string[];
  items?: JsonSchemaNode;
};

function matchesPrimitiveType(value: unknown, expected: string): boolean {
  switch (expected) {
    case "string":
      return typeof value === "string";
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "boolean":
      return typeof value === "boolean";
    case "null":
      return value === null;
    case "array":
      return Array.isArray(value);
    case "object":
      return value !== null && typeof value === "object" && !Array.isArray(value);
    default:
      return true;
  }
}

function validateValue(
  value: unknown,
  schema: JsonSchemaNode,
  label: string,
  allowStringifiedObject: boolean,
): string | null {
  if (schema.type !== undefined) {
    const allowed = Array.isArray(schema.type) ? schema.type : [schema.type];
    const ok =
      allowed.some((t) => matchesPrimitiveType(value, t)) ||
      (allowStringifiedObject && allowed.includes("object") && typeof value === "string");
    if (!ok) {
      return `${label} must be ${allowed.join(" or ")}`;
    }
  }
  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) {
    return `${label} must be one of: ${schema.enum.map((v) => JSON.stringify(v)).join(", ")}`;
  }
  if (Array.isArray(value) && schema.items) {
    for (let i = 0; i < value.length; i += 1) {
      const err = validateValue(value[i], schema.items, `${label}[${i}]`, false);
      if (err) return err;
    }
  }
  return null;
}

/**
 * Validate raw tool arguments against a tool definition's JSON Schema.
 *
 * Checks root object shape, top-level `required` keys, top-level property
 * types/enums, and array `items` types/enums. Deeper domain-specific object
 * rules (like view specs or theme WCAG contrast) stay in their domain
 * validators so rich guidance messages are preserved.
 */
export function validateToolArgs(
  schema: Record<string, unknown> | undefined,
  rawArgs: unknown,
  acceptStringifiedObjectFields?: readonly string[],
): { ok: true; value: Record<string, unknown> } | { ok: false; error: { code: "MALFORMED"; message: string } } {
  if (rawArgs === undefined) {
    // Missing args object is treated as `{}` when no fields are required.
    rawArgs = {};
  }
  if (rawArgs === null || typeof rawArgs !== "object" || Array.isArray(rawArgs)) {
    return {
      ok: false,
      error: { code: "MALFORMED", message: "Tool arguments must be a JSON object" },
    };
  }
  const rec = rawArgs as Record<string, unknown>;
  const rootSchema = (schema ?? {}) as JsonSchemaNode;
  const required = Array.isArray(rootSchema.required) ? rootSchema.required : [];
  for (const key of required) {
    if (!Object.prototype.hasOwnProperty.call(rec, key) || rec[key] === undefined) {
      return {
        ok: false,
        error: { code: "MALFORMED", message: `Missing required argument: ${key}` },
      };
    }
  }

  const properties = rootSchema.properties ?? {};
  const stringified = acceptStringifiedObjectFields
    ? new Set(acceptStringifiedObjectFields)
    : null;

  for (const [key, propSchema] of Object.entries(properties)) {
    if (!Object.prototype.hasOwnProperty.call(rec, key) || rec[key] === undefined) {
      continue;
    }
    const err = validateValue(
      rec[key],
      propSchema,
      key,
      stringified !== null && stringified.has(key),
    );
    if (err) {
      return { ok: false, error: { code: "MALFORMED", message: err } };
    }
  }

  return { ok: true, value: rec };
}

export interface PipelineCallInput {
  readonly root: string;
  readonly activeSlug: string | null;
  readonly name: string;
  readonly args: unknown;
  readonly actor: VaultActor;
  readonly grant?: ConnectedGrant;
  readonly onExecutedWrite: (result: unknown) => Promise<void>;
}

/**
 * Execute one MCP tool call through the unified 4-stage pipeline.
 */
export async function runToolPipeline(
  registry: ReadonlyMap<string, ToolSpec>,
  input: PipelineCallInput,
): Promise<unknown> {
  const { root, activeSlug, name, args, actor, grant, onExecutedWrite } = input;
  const spec = registry.get(name);
  // Fail safe: unknown tools take the write lane so nothing can race a write.
  const mutates = spec ? spec.access === "write" : true;
  let executedHandler = false;

  const run = async (): Promise<unknown> => {
    const rawRec =
      args !== null && typeof args === "object" && !Array.isArray(args)
        ? (args as Record<string, unknown>)
        : {};

    // ── Stage 1: Connected-agent authz gate (runs BEFORE schema validation) ──
    if (grant) {
      const verdict = toolAllowed(name, grant);
      if (verdict !== "allow") return grantRefusal(verdict);
      if (!spec) return { error: { code: "MALFORMED", message: `Unknown tool ${name}` } };
      if (spec.connectedGate) {
        const refused = await spec.connectedGate({ root, args: rawRec, grant });
        if (refused !== null && refused !== undefined) return refused;
      }
    }

    // ── Stage 2: Registry lookup + declarative schema validation ─────────────
    if (!spec) {
      return { error: { code: "MALFORMED", message: `Unknown tool ${name}` } };
    }
    const validated = validateToolArgs(
      spec.def.parameters,
      args,
      spec.acceptStringifiedObjectFields,
    );
    if (!validated.ok) return { error: validated.error };

    // ── Stage 3: Execute single handler ──────────────────────────────────────
    let cachedSnap: Result<VaultSnapshot> | null = null;
    const loadVault = async (): Promise<Result<VaultSnapshot>> => {
      if (!cachedSnap) cachedSnap = await openVault(root);
      return cachedSnap;
    };

    if (spec.needsVault !== false) {
      const manifest = await verifyVaultManifest(root);
      if (!manifest.ok) return { error: { code: "NOT_FOUND", message: manifest.error } };
    }

    const effectiveActor: VaultActor = grant
      ? { type: "agent", id: grant.agentId, name: grant.name }
      : actor;

    executedHandler = true;
    let result = await spec.run({
      root,
      activeSlug: grant ? null : activeSlug,
      actor: effectiveActor,
      ...(grant ? { grant } : {}),
      args: validated.value,
      openVault: loadVault,
    });

    // ── Stage 4: Connected-agent output projection ───────────────────────────
    if (grant && spec.projectConnected) {
      result = await spec.projectConnected(result, {
        root,
        args: validated.value,
        grant,
      });
    }

    return result;
  };

  const result = mutates
    ? await withVaultWrite(root, run)
    : await withVaultRead(root, run);

  if (mutates && executedHandler) {
    await onExecutedWrite(result);
  }
  return result;
}
