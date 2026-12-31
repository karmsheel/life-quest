#!/usr/bin/env node
/**
 * Build and verify the official LifeQuest extension registry (`registry/registry.json`).
 *
 * Reads every package under `registry/cards/<id>/` and `registry/themes/<id>/`,
 * validates its `manifest.json` and entry file, computes SHA-256 digests, and
 * writes `registry/registry.json` with relative asset URLs that resolve cleanly
 * when published at `https://karmsheel.github.io/life-quest/registry/`.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const registryRoot = path.join(repoRoot, "registry");
const MAX_PAYLOAD_BYTES = 256 * 1024;
const SLUG = /^[a-z0-9][a-z0-9-]{1,39}$/;
const SEMVER = /^\d+\.\d+\.\d+$/;
const ALLOWED_READS = new Set(["goals", "events", "domains", "log", "tasks", "domain-sql"]);
const ALLOWED_OVERRIDES = new Set([
  "goal-progress",
  "deadline",
  "today-week",
  "today-practices",
  "recent-log",
  "library-store",
  "companion-brief",
]);

function sha256(buf) {
  return crypto.createHash("sha256").update(buf).digest("hex");
}

function collectKind(kind) {
  const folder = path.join(registryRoot, kind === "card" ? "cards" : "themes");
  if (!fs.existsSync(folder)) return [];
  const entries = [];
  for (const dirent of fs.readdirSync(folder, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (!dirent.isDirectory()) continue;
    const pkgDir = path.join(folder, dirent.name);
    const manifestPath = path.join(pkgDir, "manifest.json");
    if (!fs.existsSync(manifestPath)) {
      throw new Error(`Missing manifest.json in ${pkgDir}`);
    }
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    if (manifest.id !== dirent.name || !SLUG.test(manifest.id)) {
      throw new Error(`Invalid manifest.id in ${manifestPath}`);
    }
    if (manifest.kind !== kind) {
      throw new Error(`manifest.kind in ${manifestPath} must be "${kind}"`);
    }
    if (typeof manifest.name !== "string" || !manifest.name.trim()) {
      throw new Error(`manifest.name missing in ${manifestPath}`);
    }
    if (typeof manifest.version !== "string" || !SEMVER.test(manifest.version)) {
      throw new Error(`manifest.version invalid in ${manifestPath}`);
    }
    if (typeof manifest.minAppVersion !== "string" || !SEMVER.test(manifest.minAppVersion)) {
      throw new Error(`manifest.minAppVersion invalid in ${manifestPath}`);
    }
    const expectedEntry = kind === "card" ? "card.html" : "theme.json";
    if (manifest.entry !== expectedEntry) {
      throw new Error(`manifest.entry in ${manifestPath} must be "${expectedEntry}"`);
    }
    if (kind === "card") {
      if (!Array.isArray(manifest.reads) || manifest.reads.some((r) => !ALLOWED_READS.has(r))) {
        throw new Error(`manifest.reads invalid in ${manifestPath}`);
      }
      if (manifest.overrides !== undefined && !ALLOWED_OVERRIDES.has(manifest.overrides)) {
        throw new Error(`manifest.overrides invalid in ${manifestPath}`);
      }
    }
    const entryPath = path.join(pkgDir, expectedEntry);
    if (!fs.existsSync(entryPath)) {
      throw new Error(`Missing entry file ${expectedEntry} in ${pkgDir}`);
    }
    const payload = fs.readFileSync(entryPath);
    if (payload.byteLength > MAX_PAYLOAD_BYTES) {
      throw new Error(`Payload exceeds ${MAX_PAYLOAD_BYTES} bytes: ${entryPath}`);
    }
    if (kind === "theme") {
      const parsedTheme = JSON.parse(payload.toString("utf8"));
      if (parsedTheme.name !== manifest.id) {
        throw new Error(`theme.json name must match manifest.id in ${entryPath}`);
      }
    }
    const relFolder = `${kind === "card" ? "cards" : "themes"}/${manifest.id}`;
    entries.push({
      id: manifest.id,
      kind,
      name: manifest.name,
      version: manifest.version,
      minAppVersion: manifest.minAppVersion,
      author: typeof manifest.author === "string" ? manifest.author : "LifeQuest",
      description: typeof manifest.description === "string" ? manifest.description : "",
      changelog: typeof manifest.changelog === "string" ? manifest.changelog : "",
      entry: expectedEntry,
      ...(kind === "card" ? { reads: manifest.reads } : {}),
      ...(manifest.overrides ? { overrides: manifest.overrides } : {}),
      ...(typeof manifest.defaultHeight === "number" ? { defaultHeight: manifest.defaultHeight } : {}),
      sha256: sha256(payload),
      bytes: payload.byteLength,
      url: `${relFolder}/${expectedEntry}`,
      manifestUrl: `${relFolder}/manifest.json`,
    });
  }
  return entries;
}

const packages = [...collectKind("card"), ...collectKind("theme")];
const index = {
  schemaVersion: 1,
  registryId: "official",
  name: "LifeQuest Official Catalog",
  packages,
};

const outPath = path.join(registryRoot, "registry.json");
fs.writeFileSync(outPath, `${JSON.stringify(index, null, 2)}\n`);
console.log(`[registry] built registry/registry.json with ${packages.length} package(s)`);
