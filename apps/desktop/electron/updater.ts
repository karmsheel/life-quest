/**
 * Auto-update, built on `electron-updater` and a release feed this repository
 * publishes beside its installer.
 *
 * The studio used to read the GitHub releases API itself, download the `.exe`
 * with `fetch`, and hand it to Windows with `shell.openPath` — which starts the
 * installer with no arguments, so a silent in-place upgrade became a wizard with
 * an install-mode page, a directory page and a Finish button. The operator
 * asked for Cloudroom's loop instead: the app notices, fetches, verifies and
 * offers one button, and the installer replaces the app without a window.
 *
 * The mechanics now belong to `electron-updater`:
 *
 *  · `latest.yml`, published next to the installer in each release, names the
 *    version, the file's size and its sha512, and carries the release's notes.
 *    The updater reads that, not the GitHub API, so the version this app
 *    compares against and the bytes it will run come from one signed-in-place
 *    document instead of a JSON feed plus a hand-picked asset.
 *  · The download is verified against the feed's sha512 and can be differential:
 *    the `.blockmap` shipped with the installer lets `electron-updater` fetch
 *    only the ranges that changed instead of all ~115 MB.
 *  · `quitAndInstall(true, true)` runs the staged installer with `/S --updated
 *    --force-run`, which is exactly the hand-off the NSIS template wants for an
 *    in-place upgrade: no window, pages skipped, and the new build reopens by
 *    itself when the install finishes.
 *
 * What stays ours is the part a library cannot decide:
 *
 *  1. The feed is read on a clock and the release is announced to the renderer
 *     (`startUpdateWatch`), because a release published while the studio is open
 *     has to arrive without a click.
 *  2. The release is downloaded in the background as soon as it is offered, so
 *     the band can say "restart to update" rather than "download and install".
 *  3. `latest.yml` is data, and this file is the one that turns data into a
 *     process launch. A file it names must be an asset of *this* repository's
 *     release (`isReleaseAssetUrl`) on a trusted host, or nothing is downloaded
 *     at all — `autoDownload` is off precisely so that check can run first. The
 *     file checked is the entry `electron-updater` will actually pick
 *     (`feedInstallerEntry`), and a download is only requested for a vetted one.
 *  4. A prerelease is never an upgrade over a release: `electron-updater` would
 *     compare semver only, and `0.5.0-beta.1` is numerically newer than `0.4.1`.
 *  5. A version tag that cannot be read fails closed — an unreadable version is
 *     not a licence to run an installer.
 *  6. A check that could not answer is reported as "could not check", never as
 *     "up to date": a check that did not happen is not a check that found
 *     nothing.
 *  7. The operator's own click (the rail's build number, Settings → Updates) is
 *     a read they chose; the watch's read is not, and a failed watch read leaves
 *     the offer on screen alone.
 *  8. Two install requests in one tick are one flight — a double click cannot
 *     start two installers.
 *  9. The launch's own check answers the whole session unless `force` asks again.
 * 10. `app.getVersion()` is not the number this build is. The renderer draws
 *     `package.json`'s version, and the feed must be compared against the same
 *     number, so in a checkout the adapter is pointed at `APP_VERSION` (in a
 *     packaged app the two are the same document).
 */
import { app } from "electron";
import fs from "node:fs";
import path from "node:path";
import type { NsisUpdater, ProgressInfo, UpdateInfo } from "electron-updater";
import pkg from "../package.json";
import {
  compareVersions,
  DEFAULT_TRUST,
  feedInstallerEntry,
  installerOf,
  isGitHubPage,
  isReleaseAssetUrl,
  isTrustedAssetUrl,
  OWNER_REPO,
  parseVersion,
  type TrustPolicy,
  type UpdateAsset,
} from "./update-trust.js";
import {
  getUpdaterFeedUrlOverride,
  getUpdaterLauncherOverride,
  getUpdaterTrustOverride,
  setUpdaterFeedUrlOverride,
  setUpdaterLauncherOverride,
  setUpdaterTrustOverride,
} from "./e2e-overrides.ts";

declare const __LIFEQUEST_E2E_SEAM__: boolean | undefined;

export { compareVersions, isGitHubPage, isReleaseAssetUrl, isTrustedAssetUrl, OWNER_REPO, parseVersion };
export type { UpdateAsset };

/**
 * The version this build *is*, baked where it is bundled.
 *
 * Deliberately the same `package.json` the renderer's badge reads its own number
 * from, rather than `app.getVersion()`: one source, bundled into both halves, so
 * the number on screen and the number the feed is compared against cannot
 * disagree. `app.getVersion()` answers with Electron's own version whenever the
 * entry point is a script rather than an app folder — which is exactly what a rig
 * that boots this bundle directly looks like — and `electron-updater` reads it
 * when it is constructed.
 */
export const APP_VERSION: string = pkg.version;

/**
 * Where the release feed lives: the newest release's own download page.
 *
 * `electron-updater`'s generic provider appends `latest.yml` to this base, and
 * GitHub resolves `releases/latest/download/<asset>` to the newest published
 * release — the same URL Cloudroom's feed uses. The trailing slash matters:
 * without it the provider builds `…/latest/downloadlatest.yml`.
 */
const DEFAULT_FEED_URL = `https://github.com/${OWNER_REPO}/releases/latest/download/`;

/**
 * Where an installer is allowed to come from.
 *
 * This is the one policy standing between the feed's answer and running an
 * executable, so it is a policy *object* rather than a constant: the auto-update
 * rig serves its own bytes over loopback (neither https nor GitHub) and has to
 * move the line, and it moves the line somewhere else again to prove the refusal
 * still fires. The product never calls the setter.
 *
 * `strictAssetPath` is the product's second half of that policy: an installer a
 * real session may run has to be an asset of *this* repository's release
 * (`https://github.com/<OWNER_REPO>/releases/download/…`), not merely a file on a
 * trusted host — `githubusercontent.com` content is writable by any GitHub
 * account, so a host allowlist alone would let a compromised feed hand the
 * updater an attacker's bytes.
 */
function activeTrustPolicy(): TrustPolicy {
  const override =
    typeof __LIFEQUEST_E2E_SEAM__ !== "boolean" || __LIFEQUEST_E2E_SEAM__
      ? getUpdaterTrustOverride()
      : null;
  return override ?? DEFAULT_TRUST;
}

/**
 * Install the e2e trust override. Called only by the e2e seam.
 *
 * Stored in `e2e-overrides.ts` behind `__LIFEQUEST_E2E_SEAM__`: in a shipped
 * build this setter is compiled out and `activeTrustPolicy()` folds to
 * `DEFAULT_TRUST` (`strictAssetPath: true`).
 */
export function setUpdateTrustPolicy(
  policy: (Omit<TrustPolicy, "strictAssetPath"> & { strictAssetPath?: boolean }) | null,
): void {
  if (typeof __LIFEQUEST_E2E_SEAM__ !== "boolean" || __LIFEQUEST_E2E_SEAM__) {
    setUpdaterTrustOverride(policy);
  }
}

export type UpdateDecision =
  | {
      state: "available";
      /** The version this build is running, as the app reports it. */
      current: string;
      latest: string;
      /** The release's own title, when it has one. */
      title: string | null;
      notes: string;
      publishedAt: string | null;
      releaseUrl: string;
      /** Null when the release names no installer; the offer is then the page. */
      installer: UpdateAsset | null;
      /**
       * True once the installer is on disk. The rail's "update ready" state and
       * the popup's one button both hang off this: an offer that is still
       * fetching bytes is not something to restart into yet.
       */
      downloaded: boolean;
      /**
       * Why the background download failed, when it did. Kept on the offer so a
       * failed fetch is not a progress bar that never fills: the dialog says
       * what went wrong and the next check starts the download again.
       */
      downloadError: string | null;
    }
  | {
      state: "current";
      current: string;
      latest: string;
      /**
       * The release payload, when the feed's newest release *is* this build —
       * the raw material for the post-update "what's new" panel. A build ahead
       * of the feed carries none of these: its notes would describe a different
       * release.
       */
      title?: string | null;
      notes?: string;
      publishedAt?: string | null;
      releaseUrl?: string;
    }
  | { state: "no_release"; current: string; error: string }
  | { state: "error"; current: string; error: string };

// —— the release payload ————————————————————————————————————————————————————

function asString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

/** A host the policy names, and not something that merely ends in its name. */
function notesOf(info: UpdateInfo): string {
  const raw = info.releaseNotes;
  if (typeof raw === "string") return raw;
  if (Array.isArray(raw)) {
    return raw
      .map((entry) =>
        typeof entry === "string" ? entry : asString(entry?.note) ?? "",
      )
      .filter(Boolean)
      .join("\n\n");
  }
  return "";
}

/**
 * The release page this version's tag would live on.
 *
 * The feed does not carry a page url, and it does not need to: the tag is derived
 * from the version, and this is the same url the release's own page has.
 */
function releaseUrlOf(version: string): string {
  return `https://github.com/${OWNER_REPO}/releases/tag/v${version}`;
}

/**
 * The answer for a feed whose newest release is not newer than this build.
 *
 * When the versions are equal the feed *is* this release, so its notes are the
 * "what's new" copy for what the operator is using. When the feed is older (a
 * development build, or a build ahead of its own release) the notes describe a
 * different release and are not attached.
 */
function currentDecision(
  current: string,
  info: UpdateInfo,
): Extract<UpdateDecision, { state: "current" }> {
  const latest = info.version;
  if (compareVersions(latest, current) !== 0) {
    return { state: "current", current, latest };
  }
  return {
    state: "current",
    current,
    latest,
    title: asString(info.releaseName),
    notes: notesOf(info),
    publishedAt: asString(info.releaseDate),
    releaseUrl: releaseUrlOf(latest),
  };
}

/**
 * The extra copy the offer shows, read from the GitHub API when the real feed is
 * in use.
 *
 * `latest.yml` can carry notes, but this repository's notes are written as the
 * GitHub release's body — a document the build cannot know before it exists. So
 * the feed stays the only source of versions and bytes, and the API is asked,
 * best effort, for the prose and the exact page. A failed or mismatched read
 * costs the notes, never the offer.
 */
async function decorate(decision: AvailableDecision): Promise<AvailableDecision> {
  if (
    (typeof __LIFEQUEST_E2E_SEAM__ !== "boolean" || __LIFEQUEST_E2E_SEAM__) &&
    getUpdaterFeedUrlOverride() !== null
  ) {
    return decision;
  }
  const release = await fetchLatestRelease();
  if (!release || release.tag !== decision.latest) return decision;
  return {
    ...decision,
    title: release.title ?? decision.title,
    notes: release.notes || decision.notes,
    publishedAt: release.publishedAt ?? decision.publishedAt,
    releaseUrl: release.url ?? decision.releaseUrl,
  };
}

/**
 * Give the *running* release its own prose.
 *
 * `latest.yml` names the version, the file and its digest, and nothing else —
 * electron-builder does not put the release body in the feed. So a "you are up
 * to date" answer used to carry an empty `notes`, and the two surfaces that read
 * them (the up-to-date dialog's fold and the What's new panel that opens after
 * an update) had nothing to draw for a release with no curated entry. The
 * GitHub API is the body's home; asking it when the feed's newest release *is*
 * this build is what gives those surfaces the copy, and a failed read still
 * leaves the version answer untouched.
 */
async function decorateCurrent(
  decision: Extract<UpdateDecision, { state: "current" }>,
): Promise<Extract<UpdateDecision, { state: "current" }>> {
  if (
    (typeof __LIFEQUEST_E2E_SEAM__ !== "boolean" || __LIFEQUEST_E2E_SEAM__) &&
    getUpdaterFeedUrlOverride() !== null
  ) {
    return decision;
  }
  if (decision.latest !== APP_VERSION) return decision;
  if (decision.notes?.trim()) return decision;
  const release = await fetchLatestRelease();
  if (!release || release.tag !== decision.latest) return decision;
  return {
    ...decision,
    title: release.title ?? decision.title ?? null,
    notes: release.notes || decision.notes || "",
    publishedAt: release.publishedAt ?? decision.publishedAt ?? null,
    releaseUrl: release.url ?? decision.releaseUrl,
  };
}

// —— the fetch ———————————————————————————————————————————————————————————————

export type UpdateCheckResult =
  | { ok: true; decision: UpdateDecision }
  | { ok: false; error: string };

/**
 * Overridable only by the e2e seam (`LIFEQUEST_E2E.updateFeedUrl`), stored in
 * `e2e-overrides.ts` behind `__LIFEQUEST_E2E_SEAM__`. Absent in shipped builds.
 */
export function setUpdateFeedUrl(url: string | null): void {
  if (typeof __LIFEQUEST_E2E_SEAM__ !== "boolean" || __LIFEQUEST_E2E_SEAM__) {
    setUpdaterFeedUrlOverride(url);
    // The adapter is built lazily, and an override can arrive before the first
    // check; dropping the instance keeps a feed change from being ignored.
    disposeUpdater();
  }
}

/** Overridable only by the e2e seam; the product always runs the staged installer. */
export function setUpdateLauncher(
  launcher: { exe: string; args?: string[] } | null,
): void {
  if (typeof __LIFEQUEST_E2E_SEAM__ !== "boolean" || __LIFEQUEST_E2E_SEAM__) {
    setUpdaterLauncherOverride(launcher);
  }
}

function feedUrl(): string {
  const override =
    typeof __LIFEQUEST_E2E_SEAM__ !== "boolean" || __LIFEQUEST_E2E_SEAM__
      ? getUpdaterFeedUrlOverride()
      : null;
  return override ?? DEFAULT_FEED_URL;
}

/**
 * The newest published release, read from the GitHub API for its prose only.
 *
 * Unauthenticated, because the repository is public: there is no token to hold
 * and nothing to store in OS secure storage.
 */
type Decor = {
  tag: string;
  title: string | null;
  notes: string;
  publishedAt: string | null;
  url: string | null;
};

let decorCache: { at: number; value: Decor | null } | null = null;

async function fetchLatestRelease(): Promise<Decor | null> {
  if (decorCache && Date.now() - decorCache.at < 60_000) return decorCache.value;

  const url = `https://api.github.com/repos/${OWNER_REPO}/releases/latest`;
  let response: Response;
  try {
    response = await fetch(url, {
      headers: {
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": `LifeQuest/${APP_VERSION}`,
      },
      redirect: "follow",
      signal: AbortSignal.timeout(5_000),
    });
  } catch {
    decorCache = { at: Date.now(), value: null };
    return null;
  }
  if (!response.ok) {
    decorCache = { at: Date.now(), value: null };
    return null;
  }
  let release: {
    tag_name?: unknown;
    name?: unknown;
    body?: unknown;
    html_url?: unknown;
    published_at?: unknown;
  };
  try {
    release = (await response.json()) as typeof release;
  } catch {
    decorCache = { at: Date.now(), value: null };
    return null;
  }
  const tag = asString(release.tag_name);
  if (!tag) {
    decorCache = { at: Date.now(), value: null };
    return null;
  }
  const page = asString(release.html_url);
  const value: Decor = {
    tag: tag.trim().replace(/^v/, ""),
    title: asString(release.name),
    notes: asString(release.body) ?? "",
    publishedAt: asString(release.published_at),
    url: page && isGitHubPage(page) ? page : null,
  };
  decorCache = { at: Date.now(), value };
  return value;
}

// —— the adapter ————————————————————————————————————————————————————————————

let instance: NsisUpdater | null = null;

/** Progress is pushed, not polled: a download reports itself as it arrives. */
let progressListener: ((progress: { downloaded: number; total: number }) => void) | null =
  null;

/** A decision main has to put in front of the renderer without being asked. */
let decisionListener: ((decision: UpdateDecision) => void) | null = null;

export function setUpdateProgressListener(
  listener: ((progress: { downloaded: number; total: number }) => void) | null,
): void {
  progressListener = listener;
}

export function setUpdateDecisionListener(
  listener: ((decision: UpdateDecision) => void) | null,
): void {
  decisionListener = listener;
}

function disposeUpdater(): void {
  if (!instance) return;
  instance.removeAllListeners();
  instance = null;
  download = null;
}

/**
 * The one adapter this process runs.
 *
 * `app.getVersion()` is what `electron-updater` compares against, and it answers
 * with Electron's own version whenever the entry point is a script rather than
 * an app folder. Point the app object at the bundled number in a checkout so a
 * rig, the bench and the packaged build all compare the same version — the
 * `package.json` the renderer's badge already draws.
 */
async function updater(): Promise<NsisUpdater> {
  if (instance) return instance;

  // `electron-updater` pulls in its own dependency tree (builder-util-runtime,
  // fs-extra, sax). It is only needed once a check or install actually runs, so
  // the module is kept out of the boot bundle and loaded on first use.
  // Under esbuild ESM splitting, dynamic import of a CJS package wraps its
  // exports under `.default`, so unwrap both namespace and default forms.
  const updaterMod = await import("electron-updater");
  const NsisUpdaterCtor =
    updaterMod.NsisUpdater ??
    (updaterMod as unknown as { default?: { NsisUpdater?: typeof NsisUpdater } })
      .default?.NsisUpdater;
  if (typeof NsisUpdaterCtor !== "function") {
    throw new Error("electron-updater did not export NsisUpdater");
  }
  if (instance) return instance;

  if (!app.isPackaged) {
    Object.defineProperty(app, "getVersion", {
      configurable: true,
      value: () => APP_VERSION,
    });
  }

  const adapter = new NsisUpdaterCtor({ provider: "generic", url: feedUrl() });
  // `electron-updater` reads `app-update.yml` from the packaged resources for
  // two things the feed file does not carry: the cache directory the download
  // lands in, and whether a signature is required. A checkout has no such file,
  // and its absence is fatal to the download, so a dev build writes the answer
  // beside its own profile and points the adapter at it. The packaged build
  // never takes this branch: `electron-builder` writes the real one.
  if (!app.isPackaged) {
    const configPath = path.join(app.getPath("userData"), "dev-app-update.yml");
    const config = [
      "provider: generic",
      `url: ${feedUrl()}`,
      "updaterCacheDirName: lifequest-updater",
      "",
    ].join("\n");
    try {
      fs.mkdirSync(path.dirname(configPath), { recursive: true });
      fs.writeFileSync(configPath, config, "utf8");
      adapter.updateConfigPath = configPath;
    } catch (error) {
      console.warn("[update] could not write the dev update config:", error);
    }
  }
  // The feed is data; this file decides what may be executed. Downloading is
  // therefore ours to start, after the file url has been checked.
  adapter.autoDownload = false;
  // A downloaded update does not install itself on an ordinary quit: the
  // operator restarts when the rail offers it, and an install that happened on
  // some unrelated quit is exactly the surprise this product avoids.
  adapter.autoInstallOnAppQuit = false;
  // `electron-updater` refuses to run unpackaged unless dev mode is forced; a
  // checkout and a rig boot the bundle directly and still have to talk to a feed.
  adapter.forceDevUpdateConfig = !app.isPackaged;
  adapter.logger = {
    info: (message?: unknown) => console.info("[update]", message),
    warn: (message?: unknown) => console.warn("[update]", message),
    error: (message?: unknown) => console.error("[update]", message),
    debug: (message: string) => console.debug("[update]", message),
  };

  adapter.on("download-progress", (progress: ProgressInfo) => {
    progressListener?.({ downloaded: progress.transferred, total: progress.total });
  });

  adapter.on("update-downloaded", (event) => {
    // Whatever was being tracked, the file that finished is the one on disk:
    // a check for a second version can join the first version's download, so
    // the event's own version — not what this module assumed — is the truth.
    download = { version: event.version, state: "ready" };
    void publishReady(event);
  });

  adapter.on("error", (error) => {
    // `checkForUpdates()` answers its own failures; this listener exists so an
    // error emitted by a download that nobody awaited is logged, not thrown.
    console.warn("[update] updater error:", error?.message ?? error);
  });

  instance = adapter;
  return adapter;
}

type DownloadState = { version: string; state: "downloading" | "ready" } | null;

let download: DownloadState = null;

/**
 * The staged installer `electron-updater` would run.
 *
 * Read from the adapter's own helper rather than remembered here, because the
 * helper is what `quitAndInstall` uses: a path this module thought was current
 * but the adapter had discarded would be an install that silently did nothing.
 */
function stagedInstaller(): string | null {
  // `file` is the downloaded installer; `packageFile` is for web installers and
  // stays null for an NSIS release, which is what this app ships.
  const helper = (instance as unknown as {
    downloadedUpdateHelper?: { file?: string | null };
  } | null)?.downloadedUpdateHelper;
  return helper?.file ?? null;
}

/**
 * Build the "available" answer from the feed's payload.
 *
 * A file the policy will not run is not offered as installable: the decision is
 * an error rather than an offer with a dead button, so the rail never glows for
 * something the app would refuse to download.
 */
type AvailableDecision = Extract<UpdateDecision, { state: "available" }>;

function availableDecision(
  current: string,
  info: UpdateInfo,
): { ok: true; decision: AvailableDecision } | { ok: false; error: string } {
  const installer = installerOf(info, feedUrl(), activeTrustPolicy());
  // The entry `electron-updater` will actually download — which is not always
  // `files[0]` — named by the feed but refused by the policy is a refusal of the
  // whole offer, and nothing is downloaded (the check below only starts a
  // download for a vetted installer).
  const declared = feedInstallerEntry(info, feedUrl());
  if (declared !== null && installer === null) {
    return {
      ok: false,
      error: `Refusing to download ${declared.name} — it is not a LifeQuest setup executable from this app's release.`,
    };
  }
  return {
    ok: true,
    decision: {
      state: "available",
      current,
      latest: info.version,
      title: asString(info.releaseName),
      notes: notesOf(info),
      publishedAt: asString(info.releaseDate),
      releaseUrl: releaseUrlOf(info.version),
      installer,
      downloaded: download?.version === info.version && download.state === "ready",
      downloadError: null,
    },
  };
}

/** Keep the session's cached answer in step with a finished download. */
async function publishReady(info: UpdateInfo): Promise<void> {
  const result = availableDecision(APP_VERSION, info);
  if (!result.ok) return;
  const decision = await decorate(result.decision);
  sessionAnswer = { ok: true, decision };
  sessionCheck = Promise.resolve(sessionAnswer);
  decisionListener?.(decision);
}

// —— the session's one answer ————————————————————————————————————————————————

let sessionCheck: Promise<UpdateCheckResult> | null = null;
let sessionAnswer: UpdateCheckResult | null = null;

/**
 * The installer this session most recently *offered*, kept in main.
 *
 * `update:install` takes its argument across the IPC boundary, so the renderer
 * names what will be executed. Remembering the offer here and accepting only a
 * byte-for-byte equal asset (name, url, size) is what makes the install a
 * decision main already made rather than something a renderer can invent.
 * Cleared whenever a check answers anything but "available", so a stale offer
 * cannot be replayed after a later check says "current".
 */
let offeredInstaller: UpdateAsset | null = null;

export type UpdateCheckOptions = {
  /** Reach the feed even when the session already has an answer. */
  force?: boolean;
  /**
   * A read on the watch's own clock rather than the operator asking.
   *
   * A background read that *fails* (offline, a 404, a rate limit) must not erase
   * the session's last answer or the installer it offered: a release the operator
   * can still install is not made stale by a check that did not happen. The
   * operator's own forced check keeps the older behaviour — a failed manual check
   * clears the offer, because the answer on screen was the one they just asked
   * for.
   */
  background?: boolean;
};

/**
 * Ask the feed for the newest release.
 *
 * Without `force` the session keeps its first answer, which is the launch's
 * check. Settings → *Check now* and the rail's build number pass `force` because
 * the operator asked by hand. The watch (`startUpdateWatch`) also passes `force`
 * — with `background: true` — because its whole job is to reach the network
 * again and notice a release published after the launch.
 */
export async function checkForUpdate(
  options: UpdateCheckOptions = {},
): Promise<UpdateCheckResult> {
  if (!options.force) {
    // The session's settled answer outranks a read that is still on its way: a
    // caller who did not ask for the network (the renderer mounting, a dialog
    // opening) should not be handed a rejection from the watch's in-flight tick
    // and lose the offer on screen.
    if (sessionAnswer) return sessionAnswer;
    if (sessionCheck) return sessionCheck;
  }

  // The answer to fall back to if a background read cannot reach the feed.
  const previousCheck = sessionCheck;
  const previousAnswer = sessionAnswer;

  const run = (async (): Promise<UpdateCheckResult> => {
    const adapter = await updater();
    let check;
    try {
      check = await adapter.checkForUpdates();
    } catch (error) {
      return { ok: false, error: describeError(error) };
    }
    if (!check) {
      return {
        ok: false,
        error: "This build cannot check for updates: the updater is not active.",
      };
    }

    const info = check.updateInfo;
    if (!parseVersion(info.version)) {
      return {
        ok: false,
        error: `The feed's version (${info.version}) is not a version number.`,
      };
    }
    if (!check.isUpdateAvailable) {
      return { ok: true, decision: await decorateCurrent(currentDecision(APP_VERSION, info)) };
    }
    // A prerelease never outranks a release: semver would say it does.
    const latest = parseVersion(info.version);
    const running = parseVersion(APP_VERSION);
    if (latest && latest.pre.length > 0 && running && running.pre.length === 0) {
      return { ok: true, decision: { state: "current", current: APP_VERSION, latest: info.version } };
    }

    const built = availableDecision(APP_VERSION, info);
    if (!built.ok) return built;

    // A download already running or finished is not restarted: a manual check in
    // the middle of the launch's download must not begin a second one, and a
    // finished file must not be fetched again. `downloadUpdate()` joins a flight
    // already in progress, so the state is only claimed while nothing is.
    //
    // And only a vetted installer is ever fetched: a feed that names no file at
    // all is an offer of its release page, and `electron-updater` must not be
    // asked to fetch whatever a legacy `path` field might name instead.
    if (
      built.decision.installer !== null &&
      (download?.version !== info.version || download.state !== "ready")
    ) {
      download = { version: info.version, state: "downloading" };
      void adapter
        .downloadUpdate()
        .catch((error) => {
          download = null;
          console.warn("[update] download failed:", error?.message ?? error);
          const failed = availableDecision(APP_VERSION, info);
          if (!failed.ok) return;
          const decision = {
            ...failed.decision,
            downloadError: error instanceof Error ? error.message : String(error),
          };
          sessionAnswer = { ok: true, decision };
          sessionCheck = Promise.resolve(sessionAnswer);
          decisionListener?.(decision);
        });
    }

    const decorated = await decorate(built.decision);
    // `built.decision` was assembled before the download started and before
    // `decorate` waited on the GitHub API. A small or differential installer can
    // finish inside that window, and a watch push carrying this stale
    // `downloaded: false` would then land after `publishReady`'s `true` and take
    // the restart band away with it. Re-read main's live download state so every
    // frame this check sends agrees with the file that is actually on disk.
    return {
      ok: true,
      decision: {
        ...decorated,
        downloaded:
          download?.version === info.version && download.state === "ready",
      },
    };
  })();

  sessionCheck = run;
  const result = await run;
  // A read that was overtaken by a newer one — the operator's forced check landing
  // while a watch read was in flight, or the other way round — must not write the
  // session's state when it lands: the newer answer already did.
  const isLatest = sessionCheck === run;
  if (!result.ok) {
    // A failed check is not an answer worth keeping: the operator's next attempt
    // should reach the network again rather than replay a dead end. A background
    // read is the exception — it is not the operator asking, and a failed read
    // must leave the offer they can still install exactly where it was.
    if (options.background) {
      if (isLatest) {
        sessionCheck = previousCheck;
        sessionAnswer = previousAnswer;
      }
      return result;
    }
    if (isLatest) {
      sessionCheck = null;
      sessionAnswer = null;
      offeredInstaller = null;
      download = null;
    }
  } else if (isLatest) {
    sessionAnswer = result;
    if (result.decision.state === "available" && result.decision.installer) {
      const { name, url, size } = result.decision.installer;
      offeredInstaller = { name, url, size };
    } else {
      offeredInstaller = null;
      if (result.decision.state !== "available") download = null;
    }
  }
  return result;
}

/**
 * The one sentence to show when the check could not answer.
 *
 * The 404 is the important one: a repository with nothing published, or a
 * release that has not finished uploading, is not "up to date". `electron-updater`
 * reports it as an `HttpError` on `latest.yml`.
 */
function describeError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const status = (error as { statusCode?: unknown } | null)?.statusCode;
  if (status === 404 || /404/.test(message)) {
    // A checkout names the url it tried: a rig whose feed has nothing published
    // and a build pointed at the wrong feed are the same sentence to an operator
    // and two different faults to whoever is reading the rig.
    const detail = app.isPackaged ? "" : ` (${message})`;
    return `GitHub has no update feed to read (HTTP 404) — nothing has been published for ${OWNER_REPO} yet.${detail}`;
  }
  if (/ERR_UPDATER_INVALID_VERSION/.test(message)) {
    return `The feed's version tag is not a version number: ${message}`;
  }
  return `Could not check for updates: ${message}`;
}

/** Test seam only: forget the session's answer. */
export function resetUpdateSession(): void {
  sessionCheck = null;
  sessionAnswer = null;
  offeredInstaller = null;
  download = null;
  decorCache = null;
}

// —— the watch ———————————————————————————————————————————————————————————————

/**
 * How often a running app reads the feed.
 *
 * The launch's check answers for the moment the operator arrives. A release
 * published while they are working used to stay invisible until they clicked the
 * build number — and they had no reason to click it, because nothing told them
 * there was news. An hour puts a fresh release in front of a running studio
 * within an hour of it being published, and `latest.yml` is one anonymous GET of
 * a public document: one read an hour, and no credential anywhere.
 */
export const UPDATE_POLL_MS = 60 * 60_000;

/** The fastest a caller may ask the watch to run — the e2e rig uses this floor. */
export const MIN_UPDATE_POLL_MS = 250;

/**
 * What the watch reports: a release to announce, or the news that a release it
 * already announced is no longer offered (withdrawn, unpublished, downgraded).
 * The two are one shape so the renderer applies one rule: the feed's latest
 * answer replaces the one on screen.
 */
export type UpdateWatchNews =
  | Extract<UpdateDecision, { state: "available" }>
  | Extract<UpdateDecision, { state: "current" }>;

type RunningWatch = { stop: () => void };

let watch: RunningWatch | null = null;

function pollIntervalOf(asked: number | undefined): number {
  if (
    typeof asked === "number" &&
    Number.isFinite(asked) &&
    asked >= MIN_UPDATE_POLL_MS
  ) {
    return Math.round(asked);
  }
  return UPDATE_POLL_MS;
}

/**
 * Read the feed on a clock, and report a release it has not reported before.
 *
 * The ways this can go wrong, written down before the code:
 *
 *  1. A read that is slower than the interval — a tick that is still in flight is
 *     skipped, so reads cannot queue faster than they finish and two flights can
 *     never land out of order.
 *  2. A read that fails — offline, a 404, a rate limit — is quiet: no news, no
 *     notification, and the previous offer stands (`background` leaves the
 *     session's answer alone). A check that did not happen is not news.
 *  3. The same release read on every tick — announced once, not repeatedly.
 *     `reported` remembers the version already announced, and is cleared when the
 *     feed stops offering it, so a release withdrawn and published again is news
 *     again.
 *  4. The watch being started twice — one timer, because two pollers would
 *     double the feed traffic and could announce the same release twice.
 *  5. A listener throwing — the timer survives it, or one renderer bug would
 *     stop the app ever hearing about a release again.
 *  6. A "current" answer with nothing previously announced — quiet, not news.
 *     Only a release that *was* announced and then stopped being offered is
 *     worth telling the renderer about, so an app that has been up to date all
 *     along never repaints its badge.
 */
export function startUpdateWatch(
  onNews: (news: UpdateWatchNews) => void,
  options: { intervalMs?: number } = {},
): () => void {
  if (watch) return watch.stop;

  let reported: string | null = null;
  let inFlight = false;

  const timer = setInterval(() => {
    if (inFlight) return;
    inFlight = true;
    void checkForUpdate({ force: true, background: true })
      .then((result) => {
        if (!result.ok) return;
        const decision = result.decision;
        if (decision.state === "available") {
          if (decision.latest === reported) return;
          reported = decision.latest;
          try {
            onNews(decision);
          } catch {
            // A listener bug is not the feed's failure: keep the clock running
            // so the next release can still be announced.
          }
        } else if (decision.state === "current" && reported !== null) {
          reported = null;
          try {
            onNews(decision);
          } catch {
            // Same as above: the next tick must still be able to report.
          }
        }
      })
      .catch(() => {
        // `checkForUpdate` answers its failures; it does not reject today. If it
        // ever does, one bad read must not stop the watch forever.
      })
      .finally(() => {
        inFlight = false;
      });
  }, pollIntervalOf(options.intervalMs));

  watch = {
    stop: () => {
      clearInterval(timer);
      watch = null;
    },
  };
  return watch.stop;
}

// —— install ——————————————————————————————————————————————————————————————————

export type InstallResult =
  | { ok: true; launched: true; installer: string }
  | { ok: false; error: string };

/**
 * The asset the renderer asked for, read defensively.
 *
 * `update:install` runs a downloaded executable, and the argument comes across
 * the IPC boundary from the renderer — so it is checked here rather than trusted.
 * A renderer bug that sent nothing would otherwise surface as a TypeError inside
 * the launch, and a renderer that sent a name with a path separator would choose
 * where the file lands.
 */
export function readAsset(input: unknown): UpdateAsset | null {
  if (!input || typeof input !== "object") return null;
  const { name, url, size } = input as {
    name?: unknown;
    url?: unknown;
    size?: unknown;
  };
  if (typeof name !== "string" || !name.trim()) return null;
  if (typeof url !== "string" || !url.trim()) return null;
  return {
    name,
    url,
    size:
      typeof size === "number" && Number.isFinite(size) && size > 0 ? size : 0,
  };
}

export type InstallRequest =
  | { ok: true; asset: UpdateAsset }
  | { ok: false; error: string };

/**
 * The install this session may run, or the reason it may not.
 *
 * Every rule is checked here, before a process is started:
 *
 *  - the argument is a well-formed asset;
 *  - its url is on a trusted host under the current policy;
 *  - under the product policy it is an asset of this repository's release
 *    (`isReleaseAssetUrl`), not merely some trusted host;
 *  - its name is a LifeQuest setup executable;
 *  - it is exactly the installer main itself last offered. The renderer cannot
 *    name a URL; it can only agree to the one main already chose;
 *  - and that installer is on disk and finished downloading.
 */
export function validateInstallRequest(input: unknown): InstallRequest {
  const asset = readAsset(input);
  if (!asset) {
    return {
      ok: false,
      error: "The release did not describe a Windows installer, so nothing was downloaded.",
    };
  }
  const trust = activeTrustPolicy();
  if (!isTrustedAssetUrl(asset.url, trust)) {
    return {
      ok: false,
      error: `Refusing to install ${asset.name} — it is not a trusted host.`,
    };
  }
  if (trust.strictAssetPath && !isReleaseAssetUrl(asset.url)) {
    return {
      ok: false,
      error: `Refusing to install ${asset.name} — it is not a release asset of this app.`,
    };
  }
  if (!/-setup\.exe$/i.test(asset.name)) {
    return {
      ok: false,
      error: `Refusing to run ${asset.name} — it is not a LifeQuest setup executable.`,
    };
  }
  const offered = offeredInstaller;
  if (
    !offered ||
    offered.name !== asset.name ||
    offered.url !== asset.url ||
    offered.size !== asset.size
  ) {
    return {
      ok: false,
      error: "Refusing to install an update this session did not offer.",
    };
  }
  const staged = stagedInstaller();
  // The file on disk has to be *this* offer's file. A download left over from a
  // different release would otherwise satisfy "something is ready" and install
  // the wrong version.
  if (
    !download ||
    download.state !== "ready" ||
    !staged ||
    path.basename(staged) !== offered.name
  ) {
    return {
      ok: false,
      error: "The update is still downloading — the installer is not on disk yet.",
    };
  }
  return { ok: true, asset };
}

let installFlight = false;

/** True once an update hand-off has started so window-close does not trap quit. */
export function isUpdateInstallInFlight(): boolean {
  return installFlight;
}

/**
 * The one process this app starts on the operator's behalf.
 *
 * `quitAndInstall(true, true)` is the whole hand-off: silent, and the new build
 * reopens when the install finishes. A second request while the first is in
 * flight is refused rather than queued — two installers on one machine is not a
 * state to recover from, it is a state to never enter.
 */
export async function installUpdate(input: unknown): Promise<InstallResult> {
  const checked = validateInstallRequest(input);
  if (!checked.ok) return checked;
  if (installFlight) {
    return { ok: false, error: "An install is already under way." };
  }
  installFlight = true;

  const staged = stagedInstaller();
  if (!staged) {
    installFlight = false;
    return {
      ok: false,
      error: "The downloaded installer is gone — check for the update again.",
    };
  }

  const launcherOverride =
    typeof __LIFEQUEST_E2E_SEAM__ !== "boolean" || __LIFEQUEST_E2E_SEAM__
      ? getUpdaterLauncherOverride()
      : null;
  if (launcherOverride) {
    // The rig's hand-off: the staged file goes to a launcher the rig owns, and
    // the app still quits the way a real install would.
    const { spawn } = await import("node:child_process");
    try {
      const child = spawn(
        launcherOverride.exe,
        [...(launcherOverride.args ?? []), staged],
        { detached: true, stdio: "ignore" },
      );
      child.unref();
    } catch (error) {
      installFlight = false;
      return {
        ok: false,
        error: `Could not start the installer: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
    setTimeout(() => {
      app.quit();
    }, 1000);
    return { ok: true, launched: true, installer: staged };
  }

  try {
    // Silent, and reopened when it is done. `electron-updater` spawns the staged
    // installer detached and quits this process so nothing holds the files the
    // installer has to replace.
    (await updater()).quitAndInstall(true, true);
  } catch (error) {
    installFlight = false;
    return {
      ok: false,
      error: `Could not start the installer: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
  return { ok: true, launched: true, installer: staged };
}
