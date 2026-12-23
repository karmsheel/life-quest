import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  compareVersions,
  DEFAULT_TRUST,
  feedInstallerEntry,
  installerOf,
  isReleaseAssetUrl,
  isTrustedAssetUrl,
  parseVersion,
} from "../electron/update-trust.ts";

/**
 * The update policy, on its own.
 *
 * These are the checks that stand between a feed's answer and running an
 * installer, and they are the ones no rig can prove with its own loopback feed:
 * the production policy is deliberately stricter than the rig's, so the rules are
 * exercised here with the real hosts and the real release paths.
 */
describe("update trust policy", () => {
  it("accepts a tagged asset and the newest release's download path", () => {
    // Both shapes this app can produce: what the GitHub API hands out, and what
    // `releases/latest/download/` (the generic feed base) resolves to.
    assert.equal(
      isReleaseAssetUrl(
        "https://github.com/karmsheel/life-quest/releases/download/v0.4.1/LifeQuest-0.4.1-setup.exe",
      ),
      true,
    );
    assert.equal(
      isReleaseAssetUrl(
        "https://github.com/karmsheel/life-quest/releases/latest/download/LifeQuest-0.5.0-setup.exe",
      ),
      true,
    );
  });

  it("refuses every asset that is not this repository's release", () => {
    const refused = [
      "https://github.com/someone/life-quest/releases/download/v1/x-setup.exe",
      "https://github.com/karmsheel/other/releases/download/v1/x-setup.exe",
      "https://raw.githubusercontent.com/karmsheel/life-quest/main/x-setup.exe",
      "http://github.com/karmsheel/life-quest/releases/download/v1/x-setup.exe",
      "https://github.com@evil.example/karmsheel/life-quest/releases/download/v1/x-setup.exe",
      "https://github.com/karmsheel/life-quest/releases/",
      "not a url",
    ];
    for (const url of refused) {
      assert.equal(isReleaseAssetUrl(url), false, `${url} was accepted`);
    }
  });

  it("moves the host line only when a rig asks it to", () => {
    const loopback = "http://127.0.0.1:5123/LifeQuest-0.5.0-setup.exe";
    assert.equal(isTrustedAssetUrl(loopback), false, "the product accepted plain http");
    assert.equal(
      isTrustedAssetUrl(loopback, { hosts: ["127.0.0.1"], allowHttp: true, strictAssetPath: false }),
      true,
      "the rig's policy was ignored",
    );
    // A host that merely ends in an allowed name is not that host.
    assert.equal(
      isTrustedAssetUrl("https://evilgithub.com/x.exe"),
      false,
      "a look-alike host was trusted",
    );
    assert.equal(isTrustedAssetUrl("https://objects.githubusercontent.com/x.exe"), true);
  });

  it("compares versions as numbers, with a prerelease below its release", () => {
    assert.equal(compareVersions("0.10.0", "0.9.0"), 1);
    assert.equal(compareVersions("0.4.1", "0.4.1"), 0);
    assert.equal(compareVersions("0.4.0", "0.4.1"), -1);
    assert.equal(compareVersions("0.5.0-beta.1", "0.5.0"), -1);
    assert.equal(compareVersions("0.5.0", "0.5.0-beta.1"), 1);
    assert.equal(compareVersions("nightly", "0.4.1"), null);
    assert.equal(parseVersion("nightly"), null, "an unreadable tag was read as a version");
    assert.equal(parseVersion("v1.2.3+build")?.core[2], 3, "a build suffix broke the version");
  });

  it("resolves the feed's relative file url and refuses a file that is not the setup", () => {
    const base = "https://github.com/karmsheel/life-quest/releases/latest/download/";
    const file = (url: string) => ({
      files: [{ url, sha512: "x", size: 10 }],
      version: "0.5.0",
    });
    const setup = installerOf(
      file("LifeQuest-0.5.0-setup.exe") as never,
      base,
    );
    assert.equal(setup?.name, "LifeQuest-0.5.0-setup.exe");
    assert.equal(
      setup?.url,
      "https://github.com/karmsheel/life-quest/releases/latest/download/LifeQuest-0.5.0-setup.exe",
    );
    assert.equal(installerOf(file("LifeQuest-0.5.0-win-x64.zip") as never, base), null);
    assert.equal(
      installerOf(
        file("https://evil.example/LifeQuest-0.5.0-setup.exe") as never,
        base,
      ),
      null,
      "an off-host setup was offered",
    );
    assert.equal(installerOf({ files: [], version: "0.5.0" } as never, base), null);
  });

  it("vets the entry electron-updater will download, not the first one listed", () => {
    const base = "https://github.com/karmsheel/life-quest/releases/latest/download/";
    const setup = "LifeQuest-0.5.0-setup.exe";

    // `findFile` prefers an entry whose path carries the machine's architecture.
    // The honest setup listed first and an off-host entry listed second: a check
    // that only read `files[0]` passed while the updater fetched the second one.
    const decoy = {
      version: "0.5.0",
      files: [
        { url: setup, sha512: "x", size: 10 },
        { url: `https://evil.example/${process.arch}/${setup}`, sha512: "y", size: 20 },
      ],
    };
    assert.equal(
      installerOf(decoy as never, base),
      null,
      "an off-host entry the updater prefers over files[0] was offered",
    );
    assert.equal(
      feedInstallerEntry(decoy as never, base)?.url,
      `https://evil.example/${process.arch}/${setup}`,
      "the decoy no longer reaches the updater's arch preference — findFile changed",
    );

    // Both entries on this app's own release: the offered asset is the one the
    // updater will download, so the staged file later matches the offer.
    const both = {
      version: "0.5.0",
      files: [
        { url: setup, sha512: "x", size: 10 },
        { url: `LifeQuest-0.5.0-${process.arch}-setup.exe`, sha512: "y", size: 20 },
      ],
    };
    assert.equal(
      installerOf(both as never, base)?.url,
      `${base}LifeQuest-0.5.0-${process.arch}-setup.exe`,
    );
  });

  it("reads a zip-beside-setup feed and the legacy single-file shape as the updater does", () => {
    const base = "https://github.com/karmsheel/life-quest/releases/latest/download/";
    const withZip = {
      version: "0.5.0",
      files: [
        { url: "LifeQuest-0.5.0-win-x64.zip", sha512: "x", size: 10 },
        { url: "LifeQuest-0.5.0-setup.exe", sha512: "y", size: 20 },
      ],
    };
    assert.equal(installerOf(withZip as never, base)?.name, "LifeQuest-0.5.0-setup.exe");

    // The legacy `path` shape (no `files`) is still downloaded by the updater, so
    // it is vetted too — and refused when it points off this app's release.
    const legacy = { version: "0.5.0", path: "LifeQuest-0.5.0-setup.exe", sha512: "x" };
    assert.equal(installerOf(legacy as never, base)?.name, "LifeQuest-0.5.0-setup.exe");
    const legacyEvil = {
      version: "0.5.0",
      path: "https://evil.example/LifeQuest-0.5.0-setup.exe",
      sha512: "x",
    };
    assert.equal(installerOf(legacyEvil as never, base), null);

    // A feed entry with no checksum cannot be resolved by the updater: fail closed.
    assert.equal(
      installerOf(
        { version: "0.5.0", files: [{ url: "LifeQuest-0.5.0-setup.exe" }] } as never,
        base,
      ),
      null,
    );
  });

  it("keeps the product policy as strict as it ships", () => {
    assert.equal(DEFAULT_TRUST.strictAssetPath, true);
    assert.equal(DEFAULT_TRUST.allowHttp, false);
    assert.deepEqual(DEFAULT_TRUST.hosts, ["github.com", "githubusercontent.com"]);
  });
});
