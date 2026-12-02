/**
 * The wired-app acceptance run for auto-update: the REAL LifeQuest main process,
 * the REAL preload and the REAL renderer, talking to a `latest.yml` feed this rig
 * owns, downloading real bytes over the wire, and handing the staged file to a
 * launcher this rig owns.
 *
 * `update-badge.electron.mjs` proves the badge, the banner and the popup against
 * a stubbed bridge. This one covers what a stub cannot reach:
 *
 *   · the feed is read at launch, before this rig asks for anything;
 *   · a newer `latest.yml` is offered, an older or equal one is not, `0.10.0`
 *     beats `0.1.x` because the comparison is numeric, and a prerelease is never
 *     an upgrade over the release it precedes;
 *   · a version that cannot be read fails closed;
 *   · a file that is not this app's `-setup.exe`, or that sits off the trusted
 *     host, is refused before a byte moves;
 *   · a download whose bytes do not match the feed's sha512 is discarded, and
 *     the app never offers to restart into it;
 *   · a feed with nothing published answers 404, reported as "could not check",
 *     never as "up to date";
 *   · the download starts on its own once the release is offered, lands
 *     byte-for-byte, reports its progress over IPC, and turns the decision into
 *     "downloaded";
 *   · and the install hands that exact file to a launcher, with no second fetch.
 *
 * The bytes are verified by `electron-updater` against the feed's sha512. That is
 * the check this rig exercises in place of the old size comparison: the feed is
 * the only thing that says what the file should be, so a feed whose bytes differ
 * must leave nothing to run.
 *
 * Isolation: `LIFEQUEST_E2E` points the app at a throwaway profile, keeps the
 * window off the operator's desktop, and — the seams this rig exists for — moves
 * the feed and the installer launcher to ones it owns. The operator's profile is
 * never opened, and no real installer is ever run.
 *
 * Run from `apps/desktop`, with the dev server up and the main bundle built:
 *
 *   <electron> e2e/update-install.electron.mjs
 *
 * The report is the artifact, and the rigor is deliberate: a successful install
 * ends with the app quitting itself, so the process exit code is the app's own
 * and cannot carry this rig's verdict. Every assertion is therefore written into
 * `e2e/artifacts/update-install.json`, rewritten from a `process.on("exit")` hook
 * so a quit racing the run still leaves the truth behind.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { app } from "electron";

const here = path.dirname(fileURLToPath(import.meta.url));
const artifactsDir = path.join(here, "artifacts");
const REPORT = path.join(artifactsDir, "update-install.json");
const FAKE_INSTALLER = path.join(here, "fixtures", "fake-installer.mjs");

/**
 * The build under test, off the app's own `package.json` — the same file the
 * updater compares against and the badge renders. Deriving it is what keeps this
 * rig from failing on the next release: `same`, `older` and `prerelease` are all
 * defined *relative* to it below.
 */
const APP_VERSION = JSON.parse(
  fs.readFileSync(path.join(here, "..", "package.json"), "utf8"),
).version;

/** One patch below the app's own — always older, whatever the version is. */
const OLDER_VERSION = (() => {
  const [major, minor, patch] = APP_VERSION.split(".").map((part) => parseInt(part, 10));
  return patch > 0
    ? `${major}.${minor}.${patch - 1}`
    : `${major}.${Math.max(0, minor - 1)}.0`;
})();

// Two fixtures that must stay ahead of the app, for two different reasons: `0.9.0`
// is a plain newer release, and `0.10.0` exists to be compared *numerically*
// against `0.1.x` — the pair that a text comparison would get backwards.
const NEWER_VERSION = "0.9.0";
const TEN_VERSION = "0.10.0";

const failures = [];
const states = {};
const check = (label, condition, detail) => {
  if (!condition) failures.push(`${label}: ${detail}`);
  return Boolean(condition);
};

/** The bytes the stub feed serves as "the installer". */
const INSTALLER_BYTES = Buffer.from(
  "MZ\u0000\u0000LifeQuest fake setup stub — not an executable; the rig only ever\n" +
    "hands this file to the fake launcher, which records its digest and exits.\n",
  "utf8",
);
const INSTALLER_SHA = crypto.createHash("sha256").update(INSTALLER_BYTES).digest("hex");
/** `latest.yml` carries the digest base64, which is what `electron-updater` checks. */
const INSTALLER_SHA512 = crypto
  .createHash("sha512")
  .update(INSTALLER_BYTES)
  .digest("base64");

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * One `latest.yml`, as `electron-builder` writes it: the version, then the file
 * with its sha512 and size. The notes ride along in `releaseNotes`, which is
 * where the updater reads them for the offer's "what changed".
 */
function latestYml({ version, file, size, sha512 = INSTALLER_SHA512, notes = null }) {
  return [
    `version: ${version}`,
    "files:",
    `  - url: ${file}`,
    `    sha512: ${sha512}`,
    `    size: ${size}`,
    `path: ${file}`,
    `sha512: ${sha512}`,
    `size: ${size}`,
    "releaseDate: '2026-03-01T09:00:00.000Z'",
    `releaseName: LifeQuest ${version}`,
    ...(notes ? [`releaseNotes: ${JSON.stringify(notes)}`] : []),
    "",
  ].join("\n");
}

const NOTES = "- The build number glows when a newer release exists";

/** The feed's file name, as a release ships it: the asset is named for the setup. */
const setupName = (version) => `LifeQuest-${version}-setup.exe`;

/** The feed's answer for each scenario, built off the rig's live port. */
function feedFor(scenario, base) {
  const setup = (version) => ({
    version,
    // Relative on purpose: `electron-updater` resolves it against the feed's own
    // base, which is how GitHub's release pages serve their assets.
    file: setupName(version),
    size: INSTALLER_BYTES.length,
    notes: NOTES,
  });
  switch (scenario) {
    case "newer":
      return { status: 200, body: latestYml(setup(NEWER_VERSION)) };
    case "same":
      return { status: 200, body: latestYml(setup(APP_VERSION)) };
    case "older":
      return { status: 200, body: latestYml(setup(OLDER_VERSION)) };
    case "ten":
      return { status: 200, body: latestYml(setup(TEN_VERSION)) };
    case "prerelease":
      return {
        status: 200,
        body: latestYml(setup(`${APP_VERSION}-beta.1`)),
      };
    case "garbage":
      return { status: 200, body: latestYml({ ...setup("0.0.1"), version: "nightly" }) };
    case "ziponly":
      return {
        status: 200,
        body: latestYml({
          ...setup(NEWER_VERSION),
          file: `LifeQuest-${NEWER_VERSION}-win-x64.zip`,
        }),
      };
    case "untrusted":
      return {
        status: 200,
        body: latestYml({
          ...setup(NEWER_VERSION),
          // Reachable (the server is bound on both stacks), and deliberately not
          // a host the policy names.
          file: `http://localhost:${new URL(base).port}/${setupName(NEWER_VERSION)}`,
        }),
      };
    case "mismatch":
      return {
        status: 200,
        body: latestYml({
          // A version nothing has been downloaded for yet: a cached 0.9.0
          // would be reused and the bad digest never exercised.
          ...setup("0.9.1"),
          // The feed declares a digest these bytes cannot produce.
          sha512: crypto.createHash("sha512").update("different bytes").digest("base64"),
        }),
      };
    case "four04":
      return { status: 404, body: "Not Found" };
    default:
      throw new Error(`unknown scenario ${scenario}`);
  }
}

/** The feed, the asset bytes, and the counters the assertions read. */
function startFeed() {
  let scenario = "newer";
  let base = "";
  const counts = { feed: 0, asset: 0, unknown: 0 };

  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", base);
    // `electron-updater` asks for the platform's channel file: `latest.yml` on
    // Windows, `latest-linux.yml` when this rig runs on the bench's Linux. Both
    // are served from the same fixture, so the rig measures the product's
    // contract rather than the host's accident.
    if (url.pathname === "/latest.yml" || url.pathname === "/latest-linux.yml") {
      counts.feed += 1;
      const spec = feedFor(scenario, base);
      res.writeHead(spec.status, {
        "content-type": spec.status === 200 ? "text/yaml" : "text/plain",
      });
      res.end(spec.body);
      return;
    }
    if (/^\/LifeQuest-[0-9][^/]*-setup\.exe$/.test(url.pathname)) {
      counts.asset += 1;
      res.writeHead(200, {
        "content-type": "application/octet-stream",
        "content-length": String(INSTALLER_BYTES.length),
      });
      res.end(INSTALLER_BYTES);
      return;
    }
    counts.unknown += 1;
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("Not Found");
  });

  return new Promise((resolve, reject) => {
    // Bound on both stacks on purpose: the untrusted scenario has to reach this
    // same server by a *different* name, so that only the trust policy changes.
    const listen = (host) =>
      new Promise((res, rej) => {
        server.once("error", rej);
        server.listen({ port: 0, host }, () => res());
      });
    (async () => {
      try {
        await listen("::");
      } catch {
        await listen("0.0.0.0");
      }
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      base = `http://127.0.0.1:${port}`;
      resolve({
        base,
        counts,
        setScenario: (next) => {
          scenario = next;
        },
        close: () => new Promise((done) => server.close(() => done())),
      });
    })().catch(reject);
  });
}

async function main() {
  fs.mkdirSync(artifactsDir, { recursive: true });

  const feed = await startFeed();
  const workDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "lq-update-")));
  const markerFile = path.join(workDir, "fake-installer.json");
  const profileDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "lq-update-profile-")));
  fs.rmSync(markerFile, { force: true });

  const nodeBin = process.env.LIFEQUEST_E2E_NODE;
  if (!nodeBin || !fs.existsSync(nodeBin)) {
    throw new Error(
      "LIFEQUEST_E2E_NODE must name a node binary — the runner sets it (see tests/update-install-e2e.test.ts)",
    );
  }

  // A previous run's verified download lives in the updater's cache and would be
  // reused without a request, turning "the download starts on its own" into a
  // statement about the last run. The cache is the app's, not the operator's, and
  // this profile is throwaway either way.
  fs.rmSync(path.join(app.getPath("cache"), "lifequest-updater"), {
    recursive: true,
    force: true,
  });

  // Seeds the one seam, before main.js is imported: the module reads it at load.
  process.env.LIFEQUEST_E2E = JSON.stringify({
    userData: profileDir,
    showWindow: false,
    updateFeedUrl: `${feed.base}/`,
    updateLauncher: { exe: nodeBin, args: [FAKE_INSTALLER] },
    // Loopback over http, which is neither GitHub nor https: the policy has to
    // move for the rig to download at all, and one scenario moves it back to a
    // host it does not name to prove the refusal still fires.
    updateTrust: { hosts: ["127.0.0.1"], allowHttp: true },
  });
  process.env.LIFEQUEST_FAKE_INSTALLER_OUT = markerFile;

  const { bootForE2e } = await import("../dist-electron/main.js");
  const win = await bootForE2e();

  const run = (expression) => win.webContents.executeJavaScript(expression, true);

  const waitFor = async (expression, label, timeoutMs = 30_000) => {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      let value;
      try {
        value = await run(expression);
      } catch {
        value = undefined;
      }
      if (value) return value;
      if (Date.now() > deadline) throw new Error(`timed out waiting for ${label}`);
      await sleep(50);
    }
  };

  // The bridge is live as soon as the preload has run, before React mounts.
  await waitFor("Boolean(window.lifequest && window.lifequest.updateCheck)", "the preload bridge");

  // The launch's own check, fired by the renderer's `UpdateProvider` mounting —
  // not by anything this rig asked for.
  const launchDeadline = Date.now() + 20_000;
  while (feed.counts.feed < 1 && Date.now() < launchDeadline) {
    await sleep(50);
  }
  states.launch = { feedRequestsBeforeExplicitCalls: feed.counts.feed };
  check(
    "the launch asks the feed on its own",
    feed.counts.feed >= 1,
    `the feed saw ${feed.counts.feed} requests before this rig asked for anything`,
  );

  // Real listeners on the real channels, so the progress and "ready" facts below
  // are the ones main actually sent rather than ones this rig invented.
  await run(`(() => {
    window.__progress = [];
    window.__decisions = [];
    window.lifequest.onUpdateProgress((p) => window.__progress.push(p));
    window.lifequest.onUpdateDecision((d) => window.__decisions.push(d));
    return true;
  })()`);

  const decide = async (scenario) => {
    feed.setScenario(scenario);
    return run(`window.lifequest.updateCheck({ force: true })`);
  };

  /** Wait until main's session answer says the installer is on disk. */
  const waitReady = async (label) => {
    const deadline = Date.now() + 30_000;
    for (;;) {
      const answer = await run("window.lifequest.updateCheck()");
      if (answer?.ok === true && answer.decision?.state === "available" && answer.decision.downloaded) {
        return answer;
      }
      if (Date.now() > deadline) {
        throw new Error(`timed out waiting for ${label}: ${JSON.stringify(answer)}`);
      }
      await sleep(100);
    }
  };

  states.feedCounts = { ...feed.counts };
  states.fixtures = {
    appVersion: APP_VERSION,
    older: OLDER_VERSION,
    newer: NEWER_VERSION,
    ten: TEN_VERSION,
  };

  // ── 1 — a newer feed is offered, and downloaded without being asked ───────
  const newer = await decide("newer");
  states.newer = newer;
  check(
    "a newer release is offered",
    newer?.ok === true && newer.decision.state === "available",
    `decision ${JSON.stringify(newer)}`,
  );
  check(
    "the offered version is the feed's, and the running one is this build's",
    newer?.decision?.latest === NEWER_VERSION && newer?.decision?.current === APP_VERSION,
    `latest ${newer?.decision?.latest}, current ${newer?.decision?.current}`,
  );
  check(
    "the release's notes and page come through",
    (newer?.decision?.notes ?? "").includes("build number glows") &&
      newer?.decision?.releaseUrl ===
        `https://github.com/karmsheel/life-quest/releases/tag/v${NEWER_VERSION}`,
    `notes ${JSON.stringify(newer?.decision?.notes)}, url ${newer?.decision?.releaseUrl}`,
  );
  check(
    "the feed's setup file is the installer",
    newer?.decision?.installer?.name === `LifeQuest-${NEWER_VERSION}-setup.exe` &&
      newer?.decision?.installer?.size === INSTALLER_BYTES.length,
    `installer ${JSON.stringify(newer?.decision?.installer)}`,
  );
  check(
    "the decision says whether the installer is on disk",
    typeof newer?.decision?.downloaded === "boolean",
    `downloaded ${JSON.stringify(newer?.decision?.downloaded)}`,
  );

  const ready = await waitReady("the installer download");
  states.ready = {
    downloaded: ready.decision.downloaded,
    assetRequests: feed.counts.asset,
  };
  check(
    "the download starts on its own, with no install call",
    feed.counts.asset >= 1,
    `the feed served the asset ${feed.counts.asset} time(s)`,
  );
  check(
    "the decision turns to downloaded when the bytes are on disk",
    ready.decision.downloaded === true,
    `decision ${JSON.stringify(ready.decision)}`,
  );

  // ── 2 — the version rules ────────────────────────────────────────────────
  const same = await decide("same");
  states.same = same;
  check(
    "the same version is not an update",
    same?.ok === true && same.decision.state === "current",
    `decision ${JSON.stringify(same)}`,
  );

  const older = await decide("older");
  states.older = older;
  check(
    "an older release is not an update — a downgrade is not an upgrade",
    older?.ok === true && older.decision.state === "current",
    `decision ${JSON.stringify(older)}`,
  );

  const ten = await decide("ten");
  states.ten = ten;
  check(
    `${TEN_VERSION} is newer than ${APP_VERSION}, compared as numbers and not as text`,
    ten?.ok === true && ten.decision.state === "available" && ten.decision.latest === TEN_VERSION,
    `decision ${JSON.stringify(ten)}`,
  );

  const prerelease = await decide("prerelease");
  states.prerelease = prerelease;
  check(
    "a prerelease of this version is not an update",
    prerelease?.ok === true && prerelease.decision.state === "current",
    `decision ${JSON.stringify(prerelease)}`,
  );

  const garbage = await decide("garbage");
  states.garbage = garbage;
  check(
    "a version that is not a version number fails closed",
    garbage?.ok === false && /version/i.test(garbage.error),
    `answer ${JSON.stringify(garbage)}`,
  );

  const ziponly = await decide("ziponly");
  states.ziponly = ziponly;
  check(
    "a feed naming something other than this app's setup is refused, not offered",
    ziponly?.ok === false && ziponly.error.includes("Refusing to download"),
    `answer ${JSON.stringify(ziponly)}`,
  );

  const untrusted = await decide("untrusted");
  states.untrusted = untrusted;
  check(
    "a file off the trusted host is refused before a byte moves",
    untrusted?.ok === false && untrusted.error.includes("not a LifeQuest setup"),
    `answer ${JSON.stringify(untrusted)}`,
  );

  const four04 = await decide("four04");
  states.four04 = four04;
  check(
    "a feed with no release to compare against reports that it could not check",
    four04?.ok === false && four04.error.includes("404"),
    `answer ${JSON.stringify(four04)}`,
  );

  // ── 3 — one answer a session keeps, and `force` overriding it ─────────────
  feed.setScenario("newer");
  const first = await run(`window.lifequest.updateCheck({ force: true })`);
  feed.setScenario("same");
  const cached = await run(`window.lifequest.updateCheck()`);
  const forced = await run(`window.lifequest.updateCheck({ force: true })`);
  states.session = {
    first: first?.decision?.latest,
    cached: cached?.decision?.state,
    forced: forced?.decision?.state,
  };
  check(
    "a second unforced check replays the session's answer",
    cached?.ok === true &&
      cached.decision.state === "available" &&
      cached.decision.latest === NEWER_VERSION,
    `cached ${JSON.stringify(cached?.decision)}`,
  );
  check(
    "a forced check reaches the feed again",
    forced?.ok === true && forced.decision.state === "current",
    `forced ${JSON.stringify(forced?.decision)}`,
  );

  // ── 4 — an install request the session did not make ──────────────────────
  const declaredUntrusted = await run(
    `window.lifequest.updateInstall(${JSON.stringify({
      name: `LifeQuest-${NEWER_VERSION}-setup.exe`,
      url: `http://localhost:${new URL(feed.base).port}/${setupName(NEWER_VERSION)}`,
      size: INSTALLER_BYTES.length,
    })})`,
  );
  states.declaredUntrusted = declaredUntrusted;
  check(
    "an install request naming a url off the trusted host is refused",
    declaredUntrusted?.ok === false && declaredUntrusted.error.includes("trusted host"),
    `answer ${JSON.stringify(declaredUntrusted)}`,
  );

  // ── 5 — bytes that do not match the feed's digest ────────────────────────
  feed.setScenario("mismatch");
  const mismatchDecision = await run(`window.lifequest.updateCheck({ force: true })`);
  states.mismatchDecision = mismatchDecision;
  check(
    "a release whose digest the bytes cannot match is still offered",
    mismatchDecision?.ok === true && mismatchDecision.decision.state === "available",
    `decision ${JSON.stringify(mismatchDecision)}`,
  );
  // Give the failing download time to finish failing, then ask to install it.
  await sleep(1500);
  const mismatchInstall = await run(
    `window.lifequest.updateInstall(${JSON.stringify(mismatchDecision.decision.installer)})`,
  );
  states.mismatchInstall = mismatchInstall;
  check(
    "a corrupt download is never offered as something to restart into",
    mismatchInstall?.ok === false,
    `answer ${JSON.stringify(mismatchInstall)}`,
  );
  check(
    "the corrupt download never reached the launcher",
    fs.existsSync(markerFile) === false,
    `${markerFile} exists after a digest mismatch`,
  );

  // ── 6 — the install itself: the downloaded file, handed over, no refetch ─
  feed.setScenario("newer");
  const finalDecision = await run(`window.lifequest.updateCheck({ force: true })`);
  const settled = await waitReady("the final download");
  const assetsBeforeInstall = feed.counts.asset;
  const outcome = await run(
    `window.lifequest.updateInstall(${JSON.stringify(settled.decision.installer)})`,
  );
  states.install = {
    outcome,
    assetRequests: feed.counts.asset - assetsBeforeInstall,
  };
  check(
    "the install is accepted once the file is on disk",
    outcome?.ok === true && outcome?.launched === true,
    `outcome ${JSON.stringify(outcome)} — decision ${JSON.stringify(finalDecision?.decision)}`,
  );
  check(
    "the install does not download the file again",
    states.install.assetRequests === 0,
    `the asset was fetched ${states.install.assetRequests} more time(s)`,
  );

  const staged = outcome?.ok === true ? outcome.installer : null;
  const landed = staged && fs.existsSync(staged) ? fs.readFileSync(staged) : null;
  states.landed = landed
    ? {
        path: staged,
        size: landed.length,
        sha256: crypto.createHash("sha256").update(landed).digest("hex"),
      }
    : { path: staged, missing: true };
  check(
    "the download landed on disk byte-for-byte",
    landed !== null && landed.equals(INSTALLER_BYTES),
    `landed ${JSON.stringify(states.landed)} vs the feed's ${INSTALLER_BYTES.length} bytes (${INSTALLER_SHA})`,
  );

  // The progress the renderer really received over IPC.
  const progress = await run("window.__progress");
  states.progress = progress.slice(-4);
  check(
    "the renderer received the download's progress over IPC",
    Array.isArray(progress) && progress.length > 0,
    `progress events ${JSON.stringify(progress)}`,
  );
  check(
    "the progress ends at the file's own size",
    Array.isArray(progress) &&
      progress.length > 0 &&
      progress[progress.length - 1].downloaded === INSTALLER_BYTES.length &&
      progress[progress.length - 1].total === INSTALLER_BYTES.length,
    `last event ${JSON.stringify(progress[progress.length - 1])}`,
  );

  // ── 7 — the launcher was handed exactly that file ────────────────────────
  const markerDeadline = Date.now() + 15_000;
  while (!fs.existsSync(markerFile) && Date.now() < markerDeadline) {
    await sleep(40);
  }
  const marker = fs.existsSync(markerFile)
    ? JSON.parse(fs.readFileSync(markerFile, "utf8"))
    : null;
  states.launcher = marker;
  check("the fake launcher ran", Boolean(marker), `no marker at ${markerFile}`);
  check(
    "the launcher was handed the downloaded installer by path",
    marker?.argv?.[0] === staged,
    `argv ${JSON.stringify(marker?.argv)} vs ${staged}`,
  );
  check(
    "the file handed over was the real, complete download",
    marker?.ok === true &&
      marker?.size === INSTALLER_BYTES.length &&
      marker?.sha256 === INSTALLER_SHA,
    `marker ${JSON.stringify(marker)}`,
  );

  states.steppedAside = "pending";
}

const started = Date.now();
let report = { pass: false, failures: [], note: "the run never reached its report" };

function writeReport() {
  try {
    fs.mkdirSync(artifactsDir, { recursive: true });
    fs.writeFileSync(REPORT, `${JSON.stringify(report, null, 2)}\n`);
  } catch (error) {
    console.error(`update-install: could not write the report: ${error}`);
  }
}

app.on("window-all-closed", () => {});
process.on("exit", writeReport);

app
  .whenReady()
  .then(async () => {
    try {
      await main();
      report = {
        ranAt: new Date().toISOString(),
        elapsedMs: Date.now() - started,
        states,
        failures,
        pass: failures.length === 0,
      };
    } catch (error) {
      report = {
        ranAt: new Date().toISOString(),
        elapsedMs: Date.now() - started,
        failures: [
          ...failures,
          `threw: ${error instanceof Error ? error.message : String(error)}`,
        ],
        pass: false,
      };
    }
    writeReport();

    console.log("");
    for (const row of [
      ["scenario", "current", "latest", "state", "installer"],
      ["launch", "—", "—", "asked", "—"],
      ["newer", report.states?.newer?.decision?.current, report.states?.newer?.decision?.latest, report.states?.newer?.decision?.state, report.states?.newer?.decision?.installer?.name ?? "none"],
      ["same", report.states?.same?.decision?.current, report.states?.same?.decision?.latest, report.states?.same?.decision?.state, "—"],
      ["older", report.states?.older?.decision?.current, report.states?.older?.decision?.latest, report.states?.older?.decision?.state, "—"],
      ["ten", report.states?.ten?.decision?.current, report.states?.ten?.decision?.latest, report.states?.ten?.decision?.state, "—"],
      ["prerelease", report.states?.prerelease?.decision?.current, report.states?.prerelease?.decision?.latest, report.states?.prerelease?.decision?.state, "—"],
      ["garbage tag", "—", "—", report.states?.garbage?.ok === false ? "could not check" : "—", "—"],
      ["zip only", "—", "—", report.states?.ziponly?.ok === false ? "refused" : "—", "none"],
      ["untrusted host", "—", "—", report.states?.untrusted?.ok === false ? "refused" : "—", "none"],
      ["404 (no release)", "—", "—", report.states?.four04?.ok === false ? "could not check" : "—", "—"],
    ]) {
      console.log(row.map((cell) => String(cell ?? "—").padEnd(16)).join(" "));
    }
    console.log("");
    console.log(`install: ${JSON.stringify(report.states?.install?.outcome)}`);
    console.log(`landed:   ${JSON.stringify(report.states?.landed)}`);
    console.log(`launcher: ${JSON.stringify(report.states?.launcher)}`);
    console.log(`report: ${REPORT}`);
    for (const failure of report.failures) console.log(`FAIL ${failure}`);
    console.log(report.pass ? "update install: PASS" : "update install: FAIL");

    // The app quits itself from the updater's own hand-over; nothing here calls
    // `app.exit`, because the point is to watch it step aside. If the run failed
    // there is no quit coming, so one is asked for.
    if (!report.pass) app.exit(1);
  })
  .catch((error) => {
    console.error(error);
    report = {
      ranAt: new Date().toISOString(),
      failures: [`the rig threw before it could run: ${String(error)}`],
      pass: false,
    };
    writeReport();
    app.exit(1);
  });
