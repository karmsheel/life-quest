/**
 * The update policy, as pure functions.
 *
 * Split out of `updater.ts` so it can be tested without Electron: everything in
 * this file is a string in and a boolean out, and none of it reaches for the app,
 * the updater or the network. The rules themselves are the same ones `updater.ts`
 * documents at length — this file is where they are written down once.
 */
import type { UpdateInfo } from "electron-updater";
import { findFile, resolveFiles } from "electron-updater/out/providers/Provider.js";

/** The repository whose releases are the app's own releases. */
export const OWNER_REPO = "karmsheel/life-quest";

/**
 * Where an installer is allowed to come from.
 *
 * This is the one policy standing between the feed's answer and running an
 * executable, so it is a policy *object* rather than a constant: the auto-update
 * rig serves its own bytes over loopback (neither https nor GitHub) and has to
 * move the line, and it moves the line somewhere else again to prove the refusal
 * still fires.
 */
export type TrustPolicy = {
  hosts: string[];
  allowHttp: boolean;
  strictAssetPath: boolean;
};

export const DEFAULT_TRUST: TrustPolicy = {
  hosts: ["github.com", "githubusercontent.com"],
  allowHttp: false,
  strictAssetPath: true,
};

export type UpdateAsset = {
  name: string;
  /** The absolute url the update file resolves to. */
  url: string;
  /** Declared size in bytes; 0 when the feed did not say. */
  size: number;
};

// —— versions ————————————————————————————————————————————————————————————————

type ParsedVersion = {
  core: [number, number, number];
  /** Dot-separated prerelease identifiers, empty for a release. */
  pre: string[];
};

/**
 * `v1.2.3`, `1.2.3`, `1.2`, `1.2.3-beta.1`, `1.2.3+build`. Anything else is
 * null — and null is what keeps an unreadable tag from being treated as newer.
 */
export function parseVersion(input: string): ParsedVersion | null {
  const match = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(
    input.trim(),
  );
  if (!match) return null;
  return {
    core: [
      Number(match[1]),
      Number(match[2] ?? 0),
      Number(match[3] ?? 0),
    ],
    pre: match[4] ? match[4].split(".") : [],
  };
}

/** One prerelease identifier against another, per semver: numeric below text. */
function compareIdentifier(a: string, b: string): number {
  const an = /^\d+$/.test(a);
  const bn = /^\d+$/.test(b);
  if (an && bn) return Number(a) - Number(b);
  if (an) return -1;
  if (bn) return 1;
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Negative when `a` is older than `b`, 0 when they are the same release, null
 * when either side cannot be read.
 */
export function compareVersions(a: string, b: string): number | null {
  const left = parseVersion(a);
  const right = parseVersion(b);
  if (!left || !right) return null;

  for (let i = 0; i < 3; i += 1) {
    const diff = left.core[i] - right.core[i];
    if (diff !== 0) return diff < 0 ? -1 : 1;
  }
  // A release outranks any prerelease of itself.
  if (left.pre.length === 0 && right.pre.length === 0) return 0;
  if (left.pre.length === 0) return 1;
  if (right.pre.length === 0) return -1;

  const length = Math.max(left.pre.length, right.pre.length);
  for (let i = 0; i < length; i += 1) {
    const l = left.pre[i];
    const r = right.pre[i];
    if (l === undefined) return -1;
    if (r === undefined) return 1;
    const diff = compareIdentifier(l, r);
    if (diff !== 0) return diff < 0 ? -1 : 1;
  }
  return 0;
}

/** A host the policy names, and not something that merely ends in its name. */
export function isTrustedAssetUrl(
  url: string,
  policy: TrustPolicy = DEFAULT_TRUST,
): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (
    parsed.protocol !== "https:" &&
    !(policy.allowHttp && parsed.protocol === "http:")
  ) {
    return false;
  }
  const host = parsed.hostname.toLowerCase();
  return policy.hosts.some(
    (allowed) => host === allowed || host.endsWith(`.${allowed}`),
  );
}

/**
 * A GitHub page, for the one link this app opens in the operator's own browser.
 *
 * Deliberately *not* the installer's trust policy, which is about where an
 * executable may come from: the release page is a link, and it should be the
 * repository's page whether or not the machine's download policy has been moved.
 */
export function isGitHubPage(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    return host === "github.com" || host.endsWith(".github.com");
  } catch {
    return false;
  }
}

/**
 * A release asset of *this* app: an https URL under
 * `https://github.com/<OWNER_REPO>/releases/<something>/download/`.
 *
 * Both shapes this app can produce are accepted: a tagged asset
 * (`releases/download/v0.5.0/…`, what the GitHub API used to hand us) and the
 * generic feed's pointer at the newest release (`releases/latest/download/…`,
 * what `latest.yml` and `electron-updater` resolve to).
 *
 * The host allowlist on its own accepts any file any GitHub account can put on
 * `raw.githubusercontent.com` — so a feed that named an attacker's bytes would
 * get them executed. This is the check that makes the download the release the
 * operator was actually offered.
 */
export function isReleaseAssetUrl(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:") return false;
  if (parsed.hostname.toLowerCase() !== "github.com") return false;
  if (parsed.username || parsed.password) return false;
  return new RegExp(
    `^/${OWNER_REPO}/releases/(?:[^/]+/)?download/`,
  ).test(parsed.pathname);
}

/**
 * The file entry `electron-updater` will actually download for this feed.
 *
 * It is not simply `files[0]`. The NSIS updater asks `findFile(resolveFiles(…),
 * "exe")` for the file it fetches, and that prefers the entry whose path carries
 * the machine's architecture (`…/x64/…`) over the first `.exe` in the list; it
 * also still understands the legacy single-file `path` shape when `files` is
 * absent. So the entry is derived with the library's own helpers rather than
 * re-implemented: the trust check has to vet the file that will be downloaded,
 * not a different one that merely sits first in the feed.
 *
 * Null when the feed names nothing downloadable, or when the entry cannot be
 * resolved (a file without a checksum makes `resolveFiles` throw) — both fail
 * closed at the caller like any other refusal.
 */
export function feedInstallerEntry(info: UpdateInfo, base: string): UpdateAsset | null {
  try {
    const baseUrl = new URL(base);
    if (!baseUrl.pathname.endsWith("/")) baseUrl.pathname += "/";
    const files = resolveFiles(info, baseUrl);
    const picked = findFile(files, "exe");
    if (!picked) return null;
    const name = picked.url.pathname.split("/").pop() ?? "";
    if (!name) return null;
    const size =
      typeof picked.info.size === "number" && picked.info.size > 0 ? picked.info.size : 0;
    return { name, url: picked.url.href, size };
  } catch {
    return null;
  }
}

/**
 * The installer this app is willing to run: the `-setup.exe` `electron-updater`
 * will download for this feed (see `feedInstallerEntry`), resolved against the
 * feed's own base and checked against the download policy.
 *
 * Null when the release carries none — a release published without a Windows
 * installer is still an available upgrade; the offer is then its page.
 */
export function installerOf(
  info: UpdateInfo,
  base: string,
  policy: TrustPolicy = DEFAULT_TRUST,
): UpdateAsset | null {
  const asset = feedInstallerEntry(info, base);
  if (!asset) return null;
  if (!/setup.*\.exe$/i.test(asset.name)) return null;
  if (!isTrustedAssetUrl(asset.url, policy)) return null;
  if (policy.strictAssetPath && !isReleaseAssetUrl(asset.url)) return null;
  return asset;
}

