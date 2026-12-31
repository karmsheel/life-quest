/**
 * Static Git-hosted extension registry client & verifier.
 *
 * Security & privacy invariants (LAWS/EXTENSIONS.md):
 *  - Zero-leak checks: fetches the shared static `registry.json` with NO
 *    installed extension ids in query params, body, or headers.
 *  - HTTPS-only in production; loopback HTTP is permitted only when the
 *    compiled-out E2E override (`__LIFEQUEST_E2E_SEAM__`) sets `allowHttp`.
 *  - Strict SHA-256 verification of downloaded payload bytes before any file
 *    is written into the vault.
 *  - Security-first updates: `autoUpdate` defaults to `false` per extension.
 *    Auto-update runs ONLY for items where the operator explicitly enabled
 *    `autoUpdate: true`, and emits an `ExtensionUpdateNotice` with the version
 *    jump, changelog, and previous-version `historyId` for 1-click rollback.
 */
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import {
  compareExtensionSemver,
  installExtensionPackage,
  isAppVersionCompatible,
  listInstalledExtensions,
  MAX_EXTENSION_MANIFEST_BYTES,
  MAX_EXTENSION_PAYLOAD_BYTES,
  OFFICIAL_REGISTRY_ID,
  OFFICIAL_REGISTRY_URL,
  parseExtensionManifest,
  parseRegistryIndex,
  readExtensionRegistries,
  type Actor,
  type CatalogPackageView,
  type ExtensionKind,
  type ExtensionRegistryEntry,
  type ExtensionRegistryIndex,
  type ExtensionRegistrySource,
  type ExtensionUpdateNotice,
  type InstalledExtension,
  type Result,
} from "@lifequest/vault-core";
import pkg from "../package.json";
import { parseThemeFile } from "../shared/theme-file.ts";
import { getExtensionRegistryE2eOverride } from "./e2e-overrides.ts";

declare const __LIFEQUEST_E2E_SEAM__: boolean | undefined;

const APP_VERSION: string = pkg.version;
const FETCH_TIMEOUT_MS = 12_000;
const MAX_REGISTRY_INDEX_BYTES = 512 * 1024;
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);

function activeRegistryOverride() {
  if (typeof __LIFEQUEST_E2E_SEAM__ === "boolean" && !__LIFEQUEST_E2E_SEAM__) {
    return null;
  }
  return getExtensionRegistryE2eOverride();
}

function resolveSourceUrl(source: ExtensionRegistrySource): string {
  if (source.official && source.id === OFFICIAL_REGISTRY_ID) {
    const override = activeRegistryOverride();
    if (override?.officialUrl) return override.officialUrl;
    return source.url || OFFICIAL_REGISTRY_URL;
  }
  return source.url;
}

function isUrlAllowed(rawUrl: string, allowHttpLoopback: boolean): { ok: true; url: URL } | { ok: false; error: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, error: `Invalid registry URL: ${rawUrl}` };
  }
  if (parsed.protocol === "https:") {
    return { ok: true, url: parsed };
  }
  if (allowHttpLoopback && parsed.protocol === "http:" && LOOPBACK_HOSTS.has(parsed.hostname)) {
    return { ok: true, url: parsed };
  }
  return { ok: false, error: `Refused non-HTTPS registry URL: ${rawUrl}` };
}

async function fetchBoundedText(
  url: URL,
  maxBytes: number,
  accept: string,
): Promise<Result<string>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url.toString(), {
      method: "GET",
      headers: {
        Accept: accept,
        "User-Agent": `LifeQuest/${APP_VERSION}`,
      },
      redirect: "error",
      signal: controller.signal,
    });
    if (!res.ok) {
      return { ok: false, error: `Registry answered HTTP ${res.status}` };
    }
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.byteLength > maxBytes) {
      return { ok: false, error: `Registry response exceeds ${maxBytes} bytes` };
    }
    return { ok: true, value: buf.toString("utf8") };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchRegistryIndexForSource(
  source: ExtensionRegistrySource,
): Promise<Result<{ index: ExtensionRegistryIndex; indexUrl: URL }>> {
  const override = activeRegistryOverride();
  const allowHttp = override?.allowHttp === true;
  const resolved = resolveSourceUrl(source);
  const urlCheck = isUrlAllowed(resolved, allowHttp);
  if (!urlCheck.ok) return urlCheck;

  const textRes = await fetchBoundedText(
    urlCheck.url,
    MAX_REGISTRY_INDEX_BYTES,
    "application/json",
  );
  if (!textRes.ok) return textRes;

  let json: unknown;
  try {
    json = JSON.parse(textRes.value);
  } catch (e) {
    return {
      ok: false,
      error: `Registry index is not valid JSON: ${e instanceof Error ? e.message : String(e)}`,
    };
  }
  const parsed = parseRegistryIndex(json, { official: source.official });
  if (!parsed.ok) return parsed;
  return { ok: true, value: { index: parsed.value, indexUrl: urlCheck.url } };
}

function resolvePayloadUrl(
  indexUrl: URL,
  entryUrl: string,
  official: boolean,
  allowHttp: boolean,
): Result<URL> {
  let target: URL;
  try {
    target = new URL(entryUrl, indexUrl);
  } catch {
    return { ok: false, error: `Invalid package asset URL: ${entryUrl}` };
  }
  const check = isUrlAllowed(target.toString(), allowHttp);
  if (!check.ok) return check;
  // Official registry assets MUST stay on the same origin as the registry index.
  if (official && target.origin !== indexUrl.origin) {
    return {
      ok: false,
      error: `Refused cross-origin asset URL for official package: ${target.origin}`,
    };
  }
  return { ok: true, value: target };
}

export type CatalogFetchResult = {
  packages: CatalogPackageView[];
  checkedAt: string;
  errors: string[];
};

export async function fetchExtensionCatalog(root: string): Promise<Result<CatalogFetchResult>> {
  const [registriesRes, installedRes] = await Promise.all([
    readExtensionRegistries(root),
    listInstalledExtensions(root),
  ]);
  if (!registriesRes.ok) return registriesRes;
  if (!installedRes.ok) return installedRes;

  const installedByKey = new Map<string, InstalledExtension>();
  for (const ext of installedRes.value) {
    installedByKey.set(`${ext.kind}:${ext.id}`, ext);
  }

  const packages: CatalogPackageView[] = [];
  const errors: string[] = [];

  for (const source of registriesRes.value) {
    if (!source.enabled) continue;
    const fetched = await fetchRegistryIndexForSource(source);
    if (!fetched.ok) {
      errors.push(`${source.name}: ${fetched.error}`);
      continue;
    }
    for (const pkgEntry of fetched.value.index.packages) {
      const key = `${pkgEntry.kind}:${pkgEntry.id}`;
      const installed = installedByKey.get(key) ?? null;
      const compatible = isAppVersionCompatible(APP_VERSION, pkgEntry.minAppVersion);
      const updateAvailable =
        installed !== null &&
        compatible &&
        compareExtensionSemver(pkgEntry.version, installed.manifest.version) > 0;
      packages.push({
        ...pkgEntry,
        registryId: source.id,
        registryName: source.name,
        official: source.official,
        compatible,
        installed,
        updateAvailable,
      });
    }
  }

  return {
    ok: true,
    value: {
      packages,
      checkedAt: new Date().toISOString(),
      errors,
    },
  };
}

function validatePayloadForKind(kind: ExtensionKind, id: string, payload: string): Result<true> {
  if (kind === "theme") {
    let json: unknown;
    try {
      json = JSON.parse(payload);
    } catch (e) {
      return {
        ok: false,
        error: `Theme payload is not valid JSON: ${e instanceof Error ? e.message : String(e)}`,
      };
    }
    const parsed = parseThemeFile(json);
    if (!parsed.ok) return { ok: false, error: `Invalid theme file: ${parsed.error}` };
    if (parsed.theme.name !== id) {
      return {
        ok: false,
        error: `Theme name '${parsed.theme.name}' does not match extension id '${id}'`,
      };
    }
  }
  return { ok: true, value: true };
}

export async function installExtensionFromCatalog(
  root: string,
  input: {
    registryId?: string;
    kind: ExtensionKind;
    id: string;
    actor: Actor;
    automatic?: boolean;
  },
): Promise<
  Result<{
    extension: InstalledExtension;
    notice: ExtensionUpdateNotice | null;
  }>
> {
  const registriesRes = await readExtensionRegistries(root);
  if (!registriesRes.ok) return registriesRes;

  const targetRegistryId = input.registryId ?? OFFICIAL_REGISTRY_ID;
  const source = registriesRes.value.find((r) => r.id === targetRegistryId && r.enabled);
  if (!source) {
    return { ok: false, error: `Registry not found or disabled: ${targetRegistryId}` };
  }

  const fetched = await fetchRegistryIndexForSource(source);
  if (!fetched.ok) return fetched;

  const pkgEntry: ExtensionRegistryEntry | undefined = fetched.value.index.packages.find(
    (p) => p.kind === input.kind && p.id === input.id,
  );
  if (!pkgEntry) {
    return { ok: false, error: `Package ${input.kind}/${input.id} not found in ${source.name}` };
  }
  if (!isAppVersionCompatible(APP_VERSION, pkgEntry.minAppVersion)) {
    return {
      ok: false,
      error: `${pkgEntry.name} requires LifeQuest ${pkgEntry.minAppVersion} or newer (current: ${APP_VERSION})`,
    };
  }

  const override = activeRegistryOverride();
  const payloadUrlRes = resolvePayloadUrl(
    fetched.value.indexUrl,
    pkgEntry.url,
    source.official,
    override?.allowHttp === true,
  );
  if (!payloadUrlRes.ok) return payloadUrlRes;

  const payloadRes = await fetchBoundedText(
    payloadUrlRes.value,
    MAX_EXTENSION_PAYLOAD_BYTES,
    input.kind === "card" ? "text/html, text/plain" : "application/json",
  );
  if (!payloadRes.ok) return payloadRes;

  const actualSha = crypto.createHash("sha256").update(payloadRes.value, "utf8").digest("hex");
  if (actualSha !== pkgEntry.sha256.toLowerCase()) {
    return {
      ok: false,
      error: `Integrity check failed for ${pkgEntry.name}: SHA-256 mismatch`,
    };
  }

  const contentValid = validatePayloadForKind(input.kind, input.id, payloadRes.value);
  if (!contentValid.ok) return contentValid;

  const installedRes = await installExtensionPackage(root, {
    manifest: {
      id: pkgEntry.id,
      kind: pkgEntry.kind,
      name: pkgEntry.name,
      version: pkgEntry.version,
      minAppVersion: pkgEntry.minAppVersion,
      author: pkgEntry.author,
      description: pkgEntry.description,
      changelog: pkgEntry.changelog,
      entry: pkgEntry.entry,
      ...(pkgEntry.reads ? { reads: pkgEntry.reads } : {}),
      ...(source.official && pkgEntry.overrides ? { overrides: pkgEntry.overrides } : {}),
      ...(pkgEntry.defaultHeight !== undefined ? { defaultHeight: pkgEntry.defaultHeight } : {}),
    },
    payload: payloadRes.value,
    sourceRegistryId: source.id,
    expectedSha256: pkgEntry.sha256,
    actor: input.actor,
    automatic: input.automatic === true,
  });
  if (!installedRes.ok) return installedRes;

  const { extension, previousVersion, historyId } = installedRes.value;
  const notice: ExtensionUpdateNotice | null =
    previousVersion && previousVersion !== extension.manifest.version
      ? {
          id: extension.id,
          kind: extension.kind,
          name: extension.manifest.name,
          fromVersion: previousVersion,
          toVersion: extension.manifest.version,
          changelog: extension.manifest.changelog,
          updatedAt: extension.updatedAt,
          historyId,
          automatic: input.automatic === true,
        }
      : null;

  return { ok: true, value: { extension, notice } };
}

export type ExtensionUpdateCheckResult = {
  checkedAt: string;
  updated: ExtensionUpdateNotice[];
  availableUpdates: CatalogPackageView[];
  errors: string[];
};

/**
 * Check all enabled registries and auto-update ONLY extensions where the
 * operator explicitly enabled `autoUpdate: true`. Everything else stays at its
 * installed version and is reported in `availableUpdates`.
 */
export async function checkExtensionUpdates(
  root: string,
  actor: Actor,
): Promise<Result<ExtensionUpdateCheckResult>> {
  const catalogRes = await fetchExtensionCatalog(root);
  if (!catalogRes.ok) return catalogRes;

  const updated: ExtensionUpdateNotice[] = [];
  const availableUpdates: CatalogPackageView[] = [];
  const errors = [...catalogRes.value.errors];

  for (const pkgView of catalogRes.value.packages) {
    if (!pkgView.updateAvailable || !pkgView.installed) continue;
    // Security-first: default is autoUpdate === false; never auto-update unless opted in.
    if (pkgView.installed.autoUpdate !== true) {
      availableUpdates.push(pkgView);
      continue;
    }
    const installRes = await installExtensionFromCatalog(root, {
      registryId: pkgView.registryId,
      kind: pkgView.kind,
      id: pkgView.id,
      actor,
      automatic: true,
    });
    if (!installRes.ok) {
      errors.push(`${pkgView.name}: ${installRes.error}`);
      availableUpdates.push(pkgView);
      continue;
    }
    if (installRes.value.notice) {
      updated.push(installRes.value.notice);
    }
  }

  return {
    ok: true,
    value: {
      checkedAt: catalogRes.value.checkedAt,
      updated,
      availableUpdates,
      errors,
    },
  };
}

export async function installLocalExtensionFolder(
  root: string,
  folderPath: string,
  actor: Actor,
): Promise<Result<InstalledExtension>> {
  try {
    const manifestPath = path.join(folderPath, "manifest.json");
    const manifestStat = await fs.stat(manifestPath);
    if (manifestStat.size > MAX_EXTENSION_MANIFEST_BYTES) {
      return { ok: false, error: "manifest.json exceeds 32 KB limit" };
    }
    const manifestRaw = await fs.readFile(manifestPath, "utf8");
    const parsedManifest = parseExtensionManifest(JSON.parse(manifestRaw), {
      // Local folders are not the official registry and may not override built-in cards.
      allowOverrides: false,
    });
    if (!parsedManifest.ok) return parsedManifest;
    const manifest = parsedManifest.value;

    const entryPath = path.join(folderPath, manifest.entry);
    const entryStat = await fs.stat(entryPath);
    if (entryStat.size === 0 || entryStat.size > MAX_EXTENSION_PAYLOAD_BYTES) {
      return {
        ok: false,
        error: `${manifest.entry} must be between 1 byte and ${MAX_EXTENSION_PAYLOAD_BYTES} bytes`,
      };
    }
    const payload = await fs.readFile(entryPath, "utf8");
    const validContent = validatePayloadForKind(manifest.kind, manifest.id, payload);
    if (!validContent.ok) return validContent;

    const installed = await installExtensionPackage(root, {
      manifest,
      payload,
      sourceRegistryId: "local",
      actor,
      automatic: false,
    });
    if (!installed.ok) return installed;
    return { ok: true, value: installed.value.extension };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
