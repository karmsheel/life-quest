import { SYSTEM_PIN_KINDS, type SystemPinKind } from "./types.ts";

/** Supported extension package kinds in v1 (extensible later to kit/skill). */
export const EXTENSION_KINDS = ["card", "theme"] as const;
export type ExtensionKind = (typeof EXTENSION_KINDS)[number];

/** Read-only vault data slices a dashboard card may declare in its manifest. */
export const EXTENSION_CARD_READS = [
  "goals",
  "events",
  "domains",
  "log",
  "tasks",
  "domain-sql",
] as const;
export type ExtensionCardRead = (typeof EXTENSION_CARD_READS)[number];

/** Valid slug for an extension id (lowercase alphanumeric + hyphens, 2-40 chars). */
export const EXTENSION_ID_PATTERN = /^[a-z0-9][a-z0-9-]{1,39}$/;

/** Strict X.Y.Z semver for extension versions and minAppVersion. */
export const EXTENSION_VERSION_PATTERN = /^\d+\.\d+\.\d+$/;

/** Strict SHA-256 hex digest. */
export const EXTENSION_SHA256_PATTERN = /^[a-f0-9]{64}$/;

/** Maximum size for an extension payload file (`card.html` or `theme.json`). */
export const MAX_EXTENSION_PAYLOAD_BYTES = 256 * 1024;

/** Maximum size for an extension manifest file. */
export const MAX_EXTENSION_MANIFEST_BYTES = 32 * 1024;

export type ExtensionManifest = {
  id: string;
  kind: ExtensionKind;
  name: string;
  version: string;
  minAppVersion: string;
  author: string;
  description: string;
  changelog: string;
  entry: "card.html" | "theme.json";
  /** Declared read-only vault projections (cards only). */
  reads?: ExtensionCardRead[];
  /** Official-registry-only built-in Home card override. */
  overrides?: SystemPinKind;
  /** Suggested initial height in pixels for a card frame (120..720). */
  defaultHeight?: number;
};

export type ExtensionRegistryEntry = ExtensionManifest & {
  sha256: string;
  bytes: number;
  /** Relative or absolute HTTPS URL for the payload file. */
  url: string;
  manifestUrl?: string;
};

export type ExtensionRegistryIndex = {
  schemaVersion: 1;
  registryId: string;
  name: string;
  packages: ExtensionRegistryEntry[];
};

export type ExtensionRegistrySource = {
  id: string;
  name: string;
  url: string;
  official: boolean;
  enabled: boolean;
};

export type InstalledExtension = {
  id: string;
  kind: ExtensionKind;
  manifest: ExtensionManifest;
  /** Whether the extension is active (renders on Home / appears in themes). */
  enabled: boolean;
  /** Security-first default: always `false` unless explicitly opted in per item. */
  autoUpdate: boolean;
  sourceRegistryId: string;
  sha256: string;
  installedAt: string;
  updatedAt: string;
  historyCount: number;
};

export type ExtensionHistoryEntry = {
  historyId: string;
  version: string;
  savedAt: string;
  sha256: string;
  changelog: string;
};

export type ExtensionUpdateNotice = {
  id: string;
  kind: ExtensionKind;
  name: string;
  fromVersion: string;
  toVersion: string;
  changelog: string;
  updatedAt: string;
  historyId: string | null;
  automatic: boolean;
};

export type CatalogPackageView = ExtensionRegistryEntry & {
  registryId: string;
  registryName: string;
  official: boolean;
  compatible: boolean;
  installed: InstalledExtension | null;
  updateAvailable: boolean;
};

export const OFFICIAL_REGISTRY_ID = "official";
export const OFFICIAL_REGISTRY_NAME = "LifeQuest Official Catalog";
export const OFFICIAL_REGISTRY_URL =
  "https://karmsheel.github.io/life-quest/registry/registry.json";

export function defaultExtensionRegistries(): ExtensionRegistrySource[] {
  return [
    {
      id: OFFICIAL_REGISTRY_ID,
      name: OFFICIAL_REGISTRY_NAME,
      url: OFFICIAL_REGISTRY_URL,
      official: true,
      enabled: true,
    },
  ];
}

export function isExtensionKind(value: unknown): value is ExtensionKind {
  return typeof value === "string" && (EXTENSION_KINDS as readonly string[]).includes(value);
}

export function isExtensionId(value: unknown): value is string {
  return typeof value === "string" && EXTENSION_ID_PATTERN.test(value);
}

export function isExtensionCardRead(value: unknown): value is ExtensionCardRead {
  return (
    typeof value === "string" &&
    (EXTENSION_CARD_READS as readonly string[]).includes(value)
  );
}

export function compareExtensionSemver(a: string, b: string): number {
  const pa = a.split("-")[0]?.split(".").map((n) => Number.parseInt(n, 10)) ?? [0, 0, 0];
  const pb = b.split("-")[0]?.split(".").map((n) => Number.parseInt(n, 10)) ?? [0, 0, 0];
  for (let i = 0; i < 3; i += 1) {
    const da = Number.isFinite(pa[i]) ? pa[i]! : 0;
    const db = Number.isFinite(pb[i]) ? pb[i]! : 0;
    if (da !== db) return da < db ? -1 : 1;
  }
  return 0;
}

export function isAppVersionCompatible(appVersion: string, minAppVersion: string): boolean {
  if (!EXTENSION_VERSION_PATTERN.test(minAppVersion)) return false;
  return compareExtensionSemver(appVersion, minAppVersion) >= 0;
}

export function parseExtensionManifest(
  raw: unknown,
  opts?: { allowOverrides?: boolean },
): { ok: true; value: ExtensionManifest } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "Manifest must be a JSON object" };
  }
  const rec = raw as Record<string, unknown>;
  if (!isExtensionId(rec.id)) {
    return { ok: false, error: "manifest.id must be a lowercase slug (2-40 chars)" };
  }
  if (!isExtensionKind(rec.kind)) {
    return { ok: false, error: "manifest.kind must be 'card' or 'theme'" };
  }
  if (typeof rec.name !== "string" || rec.name.trim().length === 0 || rec.name.length > 64) {
    return { ok: false, error: "manifest.name must be 1-64 characters" };
  }
  if (typeof rec.version !== "string" || !EXTENSION_VERSION_PATTERN.test(rec.version)) {
    return { ok: false, error: "manifest.version must be X.Y.Z semver" };
  }
  if (
    typeof rec.minAppVersion !== "string" ||
    !EXTENSION_VERSION_PATTERN.test(rec.minAppVersion)
  ) {
    return { ok: false, error: "manifest.minAppVersion must be X.Y.Z semver" };
  }
  const expectedEntry = rec.kind === "card" ? "card.html" : "theme.json";
  if (rec.entry !== expectedEntry) {
    return { ok: false, error: `manifest.entry must be '${expectedEntry}'` };
  }
  const author =
    typeof rec.author === "string" && rec.author.trim().length > 0
      ? rec.author.trim().slice(0, 64)
      : "Unknown";
  const description =
    typeof rec.description === "string" ? rec.description.trim().slice(0, 280) : "";
  const changelog =
    typeof rec.changelog === "string" ? rec.changelog.trim().slice(0, 400) : "";

  let reads: ExtensionCardRead[] | undefined;
  let overrides: SystemPinKind | undefined;
  let defaultHeight: number | undefined;

  if (rec.kind === "card") {
    if (!Array.isArray(rec.reads)) {
      return { ok: false, error: "Card manifest must declare a 'reads' array" };
    }
    const deduped: ExtensionCardRead[] = [];
    for (const item of rec.reads) {
      if (!isExtensionCardRead(item)) {
        return { ok: false, error: `Unknown card read capability: ${String(item)}` };
      }
      if (!deduped.includes(item)) deduped.push(item);
    }
    reads = deduped;

    if (rec.overrides !== undefined) {
      if (opts?.allowOverrides === false) {
        return {
          ok: false,
          error: "Only the official registry may declare a built-in card override",
        };
      }
      if (
        typeof rec.overrides !== "string" ||
        !(SYSTEM_PIN_KINDS as readonly string[]).includes(rec.overrides)
      ) {
        return { ok: false, error: `Unknown built-in override target: ${String(rec.overrides)}` };
      }
      overrides = rec.overrides as SystemPinKind;
    }

    if (rec.defaultHeight !== undefined) {
      if (
        typeof rec.defaultHeight !== "number" ||
        !Number.isFinite(rec.defaultHeight) ||
        rec.defaultHeight < 120 ||
        rec.defaultHeight > 720
      ) {
        return { ok: false, error: "manifest.defaultHeight must be between 120 and 720" };
      }
      defaultHeight = Math.round(rec.defaultHeight);
    }
  } else if (rec.overrides !== undefined) {
    return { ok: false, error: "Only card extensions may declare 'overrides'" };
  }

  return {
    ok: true,
    value: {
      id: rec.id,
      kind: rec.kind,
      name: rec.name.trim(),
      version: rec.version,
      minAppVersion: rec.minAppVersion,
      author,
      description,
      changelog,
      entry: expectedEntry,
      ...(reads !== undefined ? { reads } : {}),
      ...(overrides !== undefined ? { overrides } : {}),
      ...(defaultHeight !== undefined ? { defaultHeight } : {}),
    },
  };
}

export function parseRegistryIndex(
  raw: unknown,
  opts?: { official?: boolean },
): { ok: true; value: ExtensionRegistryIndex } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "Registry index must be a JSON object" };
  }
  const rec = raw as Record<string, unknown>;
  if (rec.schemaVersion !== 1) {
    return { ok: false, error: `Unsupported registry schemaVersion: ${String(rec.schemaVersion)}` };
  }
  if (!isExtensionId(rec.registryId)) {
    return { ok: false, error: "Registry index registryId must be a valid slug" };
  }
  if (typeof rec.name !== "string" || !rec.name.trim()) {
    return { ok: false, error: "Registry index name is required" };
  }
  if (!Array.isArray(rec.packages)) {
    return { ok: false, error: "Registry index packages must be an array" };
  }
  const packages: ExtensionRegistryEntry[] = [];
  const seen = new Set<string>();
  for (const item of rec.packages) {
    const parsedManifest = parseExtensionManifest(item, {
      allowOverrides: opts?.official === true,
    });
    if (!parsedManifest.ok) {
      return { ok: false, error: `Invalid registry package: ${parsedManifest.error}` };
    }
    const pkgRec = item as Record<string, unknown>;
    if (typeof pkgRec.sha256 !== "string" || !EXTENSION_SHA256_PATTERN.test(pkgRec.sha256)) {
      return {
        ok: false,
        error: `Registry package '${parsedManifest.value.id}' has invalid sha256`,
      };
    }
    if (
      typeof pkgRec.bytes !== "number" ||
      !Number.isFinite(pkgRec.bytes) ||
      pkgRec.bytes <= 0 ||
      pkgRec.bytes > MAX_EXTENSION_PAYLOAD_BYTES
    ) {
      return {
        ok: false,
        error: `Registry package '${parsedManifest.value.id}' has invalid byte size`,
      };
    }
    if (typeof pkgRec.url !== "string" || !pkgRec.url.trim()) {
      return {
        ok: false,
        error: `Registry package '${parsedManifest.value.id}' is missing url`,
      };
    }
    const key = `${parsedManifest.value.kind}:${parsedManifest.value.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    packages.push({
      ...parsedManifest.value,
      sha256: pkgRec.sha256,
      bytes: pkgRec.bytes,
      url: pkgRec.url.trim(),
      ...(typeof pkgRec.manifestUrl === "string" ? { manifestUrl: pkgRec.manifestUrl.trim() } : {}),
    });
  }
  return {
    ok: true,
    value: {
      schemaVersion: 1,
      registryId: rec.registryId,
      name: rec.name.trim(),
      packages,
    },
  };
}
