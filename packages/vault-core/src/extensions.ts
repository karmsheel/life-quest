import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { atomicWriteFile } from "./atomic-write.ts";
import { fileLockKey, withFileLock } from "./file-lock.ts";
import { appendLog } from "./log.ts";
import { assertPhysicalContainment, vaultPaths } from "./paths.ts";
import type { Actor, Result } from "./types.ts";
import {
  defaultExtensionRegistries,
  isExtensionId,
  isExtensionKind,
  MAX_EXTENSION_PAYLOAD_BYTES,
  OFFICIAL_REGISTRY_ID,
  parseExtensionManifest,
  type ExtensionHistoryEntry,
  type ExtensionKind,
  type ExtensionManifest,
  type ExtensionRegistrySource,
  type InstalledExtension,
} from "./extension-types.ts";

const HISTORY_RETENTION = 5;
const HISTORY_ID_PATTERN = /^[A-Za-z0-9._-]+$/;

type StoredExtensionMeta = {
  id: string;
  kind: ExtensionKind;
  enabled: boolean;
  autoUpdate: boolean;
  sourceRegistryId: string;
  sha256: string;
  installedAt: string;
  updatedAt: string;
};

type StoredExtensionsState = {
  schemaVersion: 1;
  items: Record<string, StoredExtensionMeta>;
};

type ExtensionHistorySnapshot = {
  schemaVersion: 1;
  savedAt: string;
  sha256: string;
  manifest: ExtensionManifest;
  payload: string;
};

function stateKey(kind: ExtensionKind, id: string): string {
  return `${kind}:${id}`;
}

function sha256Text(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function makeHistoryId(savedAt: string, sha: string): string {
  const stamp = savedAt.replace(/[:.]/g, "-");
  return `${stamp}--${sha.slice(0, 8)}`;
}

function withExtensionsLock<T>(root: string, task: () => Promise<T>): Promise<T> {
  return withFileLock(fileLockKey(vaultPaths(root).extensionsStateJson), task);
}

async function readStateUnlocked(root: string): Promise<StoredExtensionsState> {
  const filePath = vaultPaths(root).extensionsStateJson;
  try {
    await assertPhysicalContainment(root, filePath, "read");
    const raw = await fs.readFile(filePath, "utf8");
    const parsed = JSON.parse(raw) as Partial<StoredExtensionsState>;
    if (parsed && parsed.schemaVersion === 1 && parsed.items && typeof parsed.items === "object") {
      return { schemaVersion: 1, items: { ...parsed.items } };
    }
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") {
      // Corrupt state falls back cleanly rather than bricking the vault.
    }
  }
  return { schemaVersion: 1, items: {} };
}

async function writeStateUnlocked(root: string, state: StoredExtensionsState): Promise<void> {
  const filePath = vaultPaths(root).extensionsStateJson;
  await assertPhysicalContainment(root, filePath, "write");
  await atomicWriteFile(filePath, `${JSON.stringify(state, null, 2)}\n`);
}

async function listHistoryIdsUnlocked(
  root: string,
  kind: ExtensionKind,
  id: string,
): Promise<string[]> {
  const dir = vaultPaths(root).extensionHistoryDir(kind, id);
  try {
    await assertPhysicalContainment(root, dir, "read");
    const names = await fs.readdir(dir);
    return names
      .filter((name) => name.endsWith(".json"))
      .map((name) => name.slice(0, -".json".length))
      .filter((name) => HISTORY_ID_PATTERN.test(name) && !name.includes(".."))
      .sort()
      .reverse();
  } catch {
    return [];
  }
}

async function snapshotCurrentUnlocked(
  root: string,
  kind: ExtensionKind,
  id: string,
): Promise<string | null> {
  const paths = vaultPaths(root);
  const manifestPath = paths.extensionManifestJson(kind, id);
  const entryPath = paths.extensionEntryFile(kind, id);
  let manifestRaw: string;
  let payload: string;
  try {
    await assertPhysicalContainment(root, manifestPath, "read");
    await assertPhysicalContainment(root, entryPath, "read");
    manifestRaw = await fs.readFile(manifestPath, "utf8");
    payload = await fs.readFile(entryPath, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw e;
  }
  const parsed = parseExtensionManifest(JSON.parse(manifestRaw), { allowOverrides: true });
  if (!parsed.ok) return null;
  const savedAt = new Date().toISOString();
  const sha = sha256Text(payload);
  const historyId = makeHistoryId(savedAt, sha);
  const snapshot: ExtensionHistorySnapshot = {
    schemaVersion: 1,
    savedAt,
    sha256: sha,
    manifest: parsed.value,
    payload,
  };
  const target = paths.extensionHistoryFile(kind, id, historyId);
  await assertPhysicalContainment(root, target, "write");
  await atomicWriteFile(target, `${JSON.stringify(snapshot, null, 2)}\n`);

  const stale = (await listHistoryIdsUnlocked(root, kind, id)).slice(HISTORY_RETENTION);
  await Promise.all(
    stale.map((oldId) =>
      fs.rm(paths.extensionHistoryFile(kind, id, oldId), { force: true }).catch(() => undefined),
    ),
  );
  return historyId;
}

export async function extensionCardExists(root: string, id: string): Promise<boolean> {
  if (!isExtensionId(id)) return false;
  try {
    const manifestPath = vaultPaths(root).extensionManifestJson("card", id);
    const entryPath = vaultPaths(root).extensionEntryFile("card", id);
    await assertPhysicalContainment(root, manifestPath, "read");
    await assertPhysicalContainment(root, entryPath, "read");
    await fs.access(manifestPath);
    await fs.access(entryPath);
    return true;
  } catch {
    return false;
  }
}

export async function readExtensionRegistries(
  root: string,
): Promise<Result<ExtensionRegistrySource[]>> {
  try {
    const filePath = vaultPaths(root).extensionsRegistriesJson;
    await assertPhysicalContainment(root, filePath, "read");
    const raw = await fs.readFile(filePath, "utf8");
    const parsed = JSON.parse(raw) as { schemaVersion?: unknown; registries?: unknown };
    if (parsed && parsed.schemaVersion === 1 && Array.isArray(parsed.registries)) {
      const valid = parsed.registries.filter(
        (r): r is ExtensionRegistrySource =>
          !!r &&
          typeof r === "object" &&
          typeof (r as ExtensionRegistrySource).id === "string" &&
          typeof (r as ExtensionRegistrySource).name === "string" &&
          typeof (r as ExtensionRegistrySource).url === "string" &&
          typeof (r as ExtensionRegistrySource).enabled === "boolean" &&
          typeof (r as ExtensionRegistrySource).official === "boolean",
      );
      if (valid.length > 0) return { ok: true, value: valid };
    }
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }
  return { ok: true, value: defaultExtensionRegistries() };
}

export async function writeExtensionRegistries(
  root: string,
  registries: ExtensionRegistrySource[],
): Promise<Result<ExtensionRegistrySource[]>> {
  return withExtensionsLock(root, async () => {
    try {
      const filePath = vaultPaths(root).extensionsRegistriesJson;
      await assertPhysicalContainment(root, filePath, "write");
      await atomicWriteFile(
        filePath,
        `${JSON.stringify({ schemaVersion: 1, registries }, null, 2)}\n`,
      );
      return { ok: true, value: registries };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });
}

export async function listInstalledExtensions(
  root: string,
): Promise<Result<InstalledExtension[]>> {
  try {
    const state = await readStateUnlocked(root);
    const paths = vaultPaths(root);
    const results: InstalledExtension[] = [];

    for (const kind of ["card", "theme"] as const) {
      const kindDir = path.join(paths.extensionsDir, kind === "card" ? "cards" : "themes");
      let dirents;
      try {
        await assertPhysicalContainment(root, kindDir, "read");
        dirents = await fs.readdir(kindDir, { withFileTypes: true });
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === "ENOENT") continue;
        throw e;
      }
      for (const entry of dirents.sort((a, b) => a.name.localeCompare(b.name))) {
        if (!entry.isDirectory() || !isExtensionId(entry.name)) continue;
        const id = entry.name;
        const manifestPath = paths.extensionManifestJson(kind, id);
        const payloadPath = paths.extensionEntryFile(kind, id);
        try {
          await assertPhysicalContainment(root, manifestPath, "read");
          await assertPhysicalContainment(root, payloadPath, "read");
          const manifestRaw = await fs.readFile(manifestPath, "utf8");
          const payload = await fs.readFile(payloadPath, "utf8");
          const meta = state.items[stateKey(kind, id)];
          const isOfficial = meta?.sourceRegistryId === OFFICIAL_REGISTRY_ID;
          const parsed = parseExtensionManifest(JSON.parse(manifestRaw), {
            allowOverrides: isOfficial,
          });
          if (!parsed.ok || parsed.value.id !== id || parsed.value.kind !== kind) continue;
          const historyIds = await listHistoryIdsUnlocked(root, kind, id);
          const nowIso = new Date().toISOString();
          results.push({
            id,
            kind,
            manifest: parsed.value,
            enabled: meta ? meta.enabled !== false : true,
            // Security-first default: auto-update is always false unless explicitly enabled.
            autoUpdate: meta ? meta.autoUpdate === true : false,
            sourceRegistryId: meta?.sourceRegistryId ?? "local",
            sha256: meta?.sha256 ?? sha256Text(payload),
            installedAt: meta?.installedAt ?? nowIso,
            updatedAt: meta?.updatedAt ?? nowIso,
            historyCount: historyIds.length,
          });
        } catch {
          // Skip unreadable extension directory without failing the vault.
        }
      }
    }

    return { ok: true, value: results };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export async function getInstalledExtensionPayload(
  root: string,
  kind: ExtensionKind,
  id: string,
): Promise<Result<{ extension: InstalledExtension; payload: string }>> {
  if (!isExtensionKind(kind) || !isExtensionId(id)) {
    return { ok: false, error: "Invalid extension kind or id" };
  }
  const listRes = await listInstalledExtensions(root);
  if (!listRes.ok) return listRes;
  const extension = listRes.value.find((item) => item.kind === kind && item.id === id);
  if (!extension) return { ok: false, error: `Extension not installed: ${kind}/${id}` };
  try {
    const entryPath = vaultPaths(root).extensionEntryFile(kind, id);
    await assertPhysicalContainment(root, entryPath, "read");
    const payload = await fs.readFile(entryPath, "utf8");
    if (Buffer.byteLength(payload, "utf8") > MAX_EXTENSION_PAYLOAD_BYTES) {
      return { ok: false, error: "Extension payload exceeds 256 KB limit" };
    }
    return { ok: true, value: { extension, payload } };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export type InstallExtensionInput = {
  manifest: ExtensionManifest;
  payload: string;
  sourceRegistryId: string;
  expectedSha256?: string;
  actor: Actor;
  automatic?: boolean;
};

export type InstallExtensionResult = {
  extension: InstalledExtension;
  previousVersion: string | null;
  historyId: string | null;
};

export async function installExtensionPackage(
  root: string,
  input: InstallExtensionInput,
): Promise<Result<InstallExtensionResult>> {
  return withExtensionsLock(root, async () => {
    try {
      const allowOverrides = input.sourceRegistryId === OFFICIAL_REGISTRY_ID;
      const parsed = parseExtensionManifest(input.manifest, { allowOverrides });
      if (!parsed.ok) return parsed;
      const manifest = parsed.value;

      const byteLen = Buffer.byteLength(input.payload, "utf8");
      if (byteLen === 0 || byteLen > MAX_EXTENSION_PAYLOAD_BYTES) {
        return {
          ok: false,
          error: `Extension payload must be between 1 byte and ${MAX_EXTENSION_PAYLOAD_BYTES} bytes`,
        };
      }

      const actualSha = sha256Text(input.payload);
      if (input.expectedSha256 && actualSha !== input.expectedSha256.toLowerCase()) {
        return {
          ok: false,
          error: `SHA-256 mismatch for ${manifest.id}: expected ${input.expectedSha256}, got ${actualSha}`,
        };
      }

      const paths = vaultPaths(root);
      const manifestPath = paths.extensionManifestJson(manifest.kind, manifest.id);
      const entryPath = paths.extensionEntryFile(manifest.kind, manifest.id);

      const state = await readStateUnlocked(root);
      const key = stateKey(manifest.kind, manifest.id);
      const existingMeta = state.items[key];

      let previousVersion: string | null = null;
      try {
        const prevManifestRaw = await fs.readFile(manifestPath, "utf8");
        const prevParsed = JSON.parse(prevManifestRaw) as { version?: unknown };
        if (typeof prevParsed.version === "string") previousVersion = prevParsed.version;
      } catch {
        // Fresh install.
      }

      const historyId = await snapshotCurrentUnlocked(root, manifest.kind, manifest.id);

      await assertPhysicalContainment(root, manifestPath, "write");
      await assertPhysicalContainment(root, entryPath, "write");
      await atomicWriteFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
      await atomicWriteFile(entryPath, input.payload);

      const now = new Date().toISOString();
      const nextMeta: StoredExtensionMeta = {
        id: manifest.id,
        kind: manifest.kind,
        enabled: existingMeta ? existingMeta.enabled : true,
        // Security-first: fresh installs ALWAYS start with autoUpdate = false.
        autoUpdate: existingMeta ? existingMeta.autoUpdate === true : false,
        sourceRegistryId: input.sourceRegistryId,
        sha256: actualSha,
        installedAt: existingMeta?.installedAt ?? now,
        updatedAt: now,
      };
      state.items[key] = nextMeta;
      await writeStateUnlocked(root, state);

      const historyIds = await listHistoryIdsUnlocked(root, manifest.kind, manifest.id);
      const extension: InstalledExtension = {
        id: manifest.id,
        kind: manifest.kind,
        manifest,
        enabled: nextMeta.enabled,
        autoUpdate: nextMeta.autoUpdate,
        sourceRegistryId: nextMeta.sourceRegistryId,
        sha256: actualSha,
        installedAt: nextMeta.installedAt,
        updatedAt: nextMeta.updatedAt,
        historyCount: historyIds.length,
      };

      await appendLog(root, {
        domainSlug: null,
        type: previousVersion ? "extension.updated" : "extension.installed",
        summary: previousVersion
          ? `${input.automatic ? "Auto-updated" : "Updated"} ${manifest.kind} "${manifest.name}" (${previousVersion} → ${manifest.version})`
          : `Installed ${manifest.kind} "${manifest.name}" (${manifest.version})`,
        payload: {
          id: manifest.id,
          kind: manifest.kind,
          version: manifest.version,
          previousVersion,
          sourceRegistryId: input.sourceRegistryId,
          automatic: input.automatic === true,
        },
        actor: input.actor,
      });

      return { ok: true, value: { extension, previousVersion, historyId } };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });
}

export async function setExtensionSettings(
  root: string,
  kind: ExtensionKind,
  id: string,
  patch: { enabled?: boolean; autoUpdate?: boolean },
  actor: Actor,
): Promise<Result<InstalledExtension>> {
  if (!isExtensionKind(kind) || !isExtensionId(id)) {
    return { ok: false, error: "Invalid extension kind or id" };
  }
  return withExtensionsLock(root, async () => {
    try {
      const state = await readStateUnlocked(root);
      const key = stateKey(kind, id);
      const existing = state.items[key];
      const manifestPath = vaultPaths(root).extensionManifestJson(kind, id);
      const entryPath = vaultPaths(root).extensionEntryFile(kind, id);
      await assertPhysicalContainment(root, manifestPath, "read");
      const manifestRaw = await fs.readFile(manifestPath, "utf8");
      const payload = await fs.readFile(entryPath, "utf8");
      const sourceRegistryId = existing?.sourceRegistryId ?? "local";
      const parsed = parseExtensionManifest(JSON.parse(manifestRaw), {
        allowOverrides: sourceRegistryId === OFFICIAL_REGISTRY_ID,
      });
      if (!parsed.ok) return parsed;

      const now = new Date().toISOString();
      const nextMeta: StoredExtensionMeta = {
        id,
        kind,
        enabled: patch.enabled !== undefined ? patch.enabled : (existing?.enabled ?? true),
        autoUpdate:
          patch.autoUpdate !== undefined ? patch.autoUpdate : (existing?.autoUpdate ?? false),
        sourceRegistryId,
        sha256: existing?.sha256 ?? sha256Text(payload),
        installedAt: existing?.installedAt ?? now,
        updatedAt: now,
      };
      state.items[key] = nextMeta;
      await writeStateUnlocked(root, state);

      const historyIds = await listHistoryIdsUnlocked(root, kind, id);
      await appendLog(root, {
        domainSlug: null,
        type: "extension.settings_changed",
        summary: `Updated settings for ${kind} "${parsed.value.name}"`,
        payload: { id, kind, enabled: nextMeta.enabled, autoUpdate: nextMeta.autoUpdate },
        actor,
      });

      return {
        ok: true,
        value: {
          id,
          kind,
          manifest: parsed.value,
          enabled: nextMeta.enabled,
          autoUpdate: nextMeta.autoUpdate,
          sourceRegistryId: nextMeta.sourceRegistryId,
          sha256: nextMeta.sha256,
          installedAt: nextMeta.installedAt,
          updatedAt: nextMeta.updatedAt,
          historyCount: historyIds.length,
        },
      };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });
}

export async function listExtensionHistory(
  root: string,
  kind: ExtensionKind,
  id: string,
): Promise<Result<ExtensionHistoryEntry[]>> {
  if (!isExtensionKind(kind) || !isExtensionId(id)) {
    return { ok: false, error: "Invalid extension kind or id" };
  }
  try {
    const ids = await listHistoryIdsUnlocked(root, kind, id);
    const paths = vaultPaths(root);
    const entries: ExtensionHistoryEntry[] = [];
    for (const historyId of ids) {
      try {
        const filePath = paths.extensionHistoryFile(kind, id, historyId);
        await assertPhysicalContainment(root, filePath, "read");
        const raw = await fs.readFile(filePath, "utf8");
        const snap = JSON.parse(raw) as ExtensionHistorySnapshot;
        if (snap && snap.schemaVersion === 1 && snap.manifest) {
          entries.push({
            historyId,
            version: snap.manifest.version,
            savedAt: snap.savedAt,
            sha256: snap.sha256,
            changelog: snap.manifest.changelog ?? "",
          });
        }
      } catch {
        // Ignore unreadable snapshot.
      }
    }
    return { ok: true, value: entries };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export async function rollbackExtension(
  root: string,
  kind: ExtensionKind,
  id: string,
  historyId: string | null,
  actor: Actor,
): Promise<Result<InstalledExtension>> {
  if (!isExtensionKind(kind) || !isExtensionId(id)) {
    return { ok: false, error: "Invalid extension kind or id" };
  }
  return withExtensionsLock(root, async () => {
    try {
      const ids = await listHistoryIdsUnlocked(root, kind, id);
      const targetId = historyId ?? ids[0] ?? null;
      if (!targetId || !HISTORY_ID_PATTERN.test(targetId) || targetId.includes("..")) {
        return { ok: false, error: "No saved version available to roll back to" };
      }
      const paths = vaultPaths(root);
      const snapPath = paths.extensionHistoryFile(kind, id, targetId);
      await assertPhysicalContainment(root, snapPath, "read");
      const snapRaw = await fs.readFile(snapPath, "utf8");
      const snap = JSON.parse(snapRaw) as ExtensionHistorySnapshot;
      if (!snap || snap.schemaVersion !== 1 || typeof snap.payload !== "string") {
        return { ok: false, error: "Invalid extension history snapshot" };
      }

      const state = await readStateUnlocked(root);
      const key = stateKey(kind, id);
      const existing = state.items[key];
      const sourceRegistryId = existing?.sourceRegistryId ?? OFFICIAL_REGISTRY_ID;
      const parsed = parseExtensionManifest(snap.manifest, {
        allowOverrides: sourceRegistryId === OFFICIAL_REGISTRY_ID,
      });
      if (!parsed.ok) return parsed;

      // Snapshot the current bytes before replacing so rollback can undo rollback.
      await snapshotCurrentUnlocked(root, kind, id);

      const manifestPath = paths.extensionManifestJson(kind, id);
      const entryPath = paths.extensionEntryFile(kind, id);
      await assertPhysicalContainment(root, manifestPath, "write");
      await assertPhysicalContainment(root, entryPath, "write");
      await atomicWriteFile(manifestPath, `${JSON.stringify(parsed.value, null, 2)}\n`);
      await atomicWriteFile(entryPath, snap.payload);

      const actualSha = sha256Text(snap.payload);
      const now = new Date().toISOString();
      const nextMeta: StoredExtensionMeta = {
        id,
        kind,
        enabled: existing?.enabled ?? true,
        autoUpdate: existing?.autoUpdate ?? false,
        sourceRegistryId,
        sha256: actualSha,
        installedAt: existing?.installedAt ?? now,
        updatedAt: now,
      };
      state.items[key] = nextMeta;
      await writeStateUnlocked(root, state);

      const historyIds = await listHistoryIdsUnlocked(root, kind, id);
      await appendLog(root, {
        domainSlug: null,
        type: "extension.rolled_back",
        summary: `Rolled back ${kind} "${parsed.value.name}" to ${parsed.value.version}`,
        payload: { id, kind, version: parsed.value.version, historyId: targetId },
        actor,
      });

      return {
        ok: true,
        value: {
          id,
          kind,
          manifest: parsed.value,
          enabled: nextMeta.enabled,
          autoUpdate: nextMeta.autoUpdate,
          sourceRegistryId: nextMeta.sourceRegistryId,
          sha256: actualSha,
          installedAt: nextMeta.installedAt,
          updatedAt: nextMeta.updatedAt,
          historyCount: historyIds.length,
        },
      };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });
}

export async function removeExtension(
  root: string,
  kind: ExtensionKind,
  id: string,
  actor: Actor,
): Promise<Result<{ removed: true }>> {
  if (!isExtensionKind(kind) || !isExtensionId(id)) {
    return { ok: false, error: "Invalid extension kind or id" };
  }
  return withExtensionsLock(root, async () => {
    try {
      const paths = vaultPaths(root);
      const dir = paths.extensionDir(kind, id);
      await assertPhysicalContainment(root, dir, "write");
      await fs.rm(dir, { recursive: true, force: true });

      const state = await readStateUnlocked(root);
      delete state.items[stateKey(kind, id)];
      await writeStateUnlocked(root, state);

      await appendLog(root, {
        domainSlug: null,
        type: "extension.removed",
        summary: `Removed ${kind} extension "${id}"`,
        payload: { id, kind },
        actor,
      });
      return { ok: true, value: { removed: true } };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });
}
