/**
 * `npm run release` (Windows) / `npm run release:mac` (macOS) — the builds that ship.
 *
 * Unlike `npm run package`, this does *not* pass `--dir`, so electron-builder
 * builds every target `electron-builder.yml` lists for the chosen platform:
 *   - Windows (`--win`, default): unpacked folder, NSIS installer, portable zip,
 *     blockmap, and `latest.yml`.
 *   - macOS (`--mac`, must run on macOS): arm64 + x64 `.dmg`, `.zip`, their
 *     `.blockmap`s, and `latest-mac.yml`.
 *
 * electron-builder is run with `--publish never`: uploading is `gh release
 * create` / `gh release upload`'s job, so a build can never half-publish by
 * itself. What this script does instead is refuse to exit 0 unless every asset
 * is really on disk, and print their sizes and SHA-256 so the upload can be
 * checked against them.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { runElectronBuilder } from "./electron-builder.mjs";

const isMac = process.argv.includes("--mac");
const platform = isMac ? "mac" : "win";

if (isMac && process.platform !== "darwin") {
  console.error(
    "[release] macOS releases must be built on macOS (`hdiutil` builds the .dmg and `codesign` resets the Apple Silicon ad-hoc signature after electronFuses). Run `.github/workflows/release-mac.yml` on `macos-latest` or build on a Mac.",
  );
  process.exit(1);
}

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const releaseDir = path.join(root, "release");

const pkg = JSON.parse(
  fs.readFileSync(path.join(root, "package.json"), "utf8"),
);
const productName = "LifeQuest";
const version = pkg.version;

/**
 * The files uploaded to GitHub Releases, named as electron-builder names them.
 *
 * `latest.yml` (Windows) and `latest-mac.yml` (macOS) are the release feeds
 * `electron-updater` reads: without them there is no update notification, no
 * matter how good the installer is. The `.blockmap` files beside them enable
 * differential updates and are mandatory here so a release cannot ship without
 * them by accident.
 */
const assets = isMac
  ? [
      `${productName}-${version}-mac-arm64.dmg`,
      `${productName}-${version}-mac-arm64.dmg.blockmap`,
      `${productName}-${version}-mac-arm64.zip`,
      `${productName}-${version}-mac-arm64.zip.blockmap`,
      `${productName}-${version}-mac-x64.dmg`,
      `${productName}-${version}-mac-x64.dmg.blockmap`,
      `${productName}-${version}-mac-x64.zip`,
      `${productName}-${version}-mac-x64.zip.blockmap`,
      "latest-mac.yml",
    ]
  : [
      `${productName}-${version}-setup.exe`,
      `${productName}-${version}-setup.exe.blockmap`,
      `${productName}-${version}-win-x64.zip`,
      "latest.yml",
    ];

function sha256(file) {
  return crypto
    .createHash("sha256")
    .update(fs.readFileSync(file))
    .digest("hex");
}

function human(bytes) {
  const mb = bytes / (1024 * 1024);
  return `${mb.toFixed(1)} MB`;
}

/**
 * The wiki is part of the release.
 *
 * `scripts/docs-check.mjs` is the same gate CI runs: the version the wiki says
 * it covers, every route, rail label and Settings tab, every internal link and
 * the MkDocs nav. A release built over a stale wiki is a release whose docs
 * describe the previous one, so this refuses before electron-builder starts.
 */
const repoRoot = path.join(root, "..", "..");
try {
  execFileSync(process.execPath, [path.join(repoRoot, "scripts", "docs-check.mjs")], {
    cwd: repoRoot,
    stdio: "inherit",
  });
} catch {
  console.error(
    "[release] the wiki is out of date; fix the drift `npm run docs:check` reports, then release again.",
  );
  process.exit(1);
}

const targetLabel = isMac ? "macOS arm64 + x64" : "Windows x64";
console.log(`[release] building ${productName} ${version} for ${targetLabel}…`);
try {
  await runElectronBuilder(["--publish", "never"], { platform });
} catch (err) {
  console.error(`[release] ${err instanceof Error ? err.message : err}`);
  process.exit(1);
}

const manifest = { productName, version, platform, assets: [] };
let missing = false;

for (const name of assets) {
  const file = path.join(releaseDir, name);
  if (!fs.existsSync(file)) {
    console.error(`[release] MISSING: ${name} was not produced`);
    missing = true;
    continue;
  }
  const { size } = fs.statSync(file);
  const digest = sha256(file);
  manifest.assets.push({ name, bytes: size, sha256: digest });
  console.log(`[release] ${name}  ${human(size)}  sha256 ${digest}`);
}

if (missing) {
  console.error(
    "[release] the run did not produce every asset; refusing to call this a release.",
  );
  process.exit(1);
}

const manifestName = isMac ? "release-manifest-mac.json" : "release-manifest.json";
const manifestFile = path.join(releaseDir, manifestName);
fs.writeFileSync(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`[release] wrote ${path.relative(root, manifestFile)}`);
console.log(`[release] ${productName} ${version} (${targetLabel}) is ready to upload.`);
