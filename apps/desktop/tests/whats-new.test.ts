import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  compareVersions,
  curatedRelease,
  formatReleaseDate,
  parseReleaseNotes,
  plainText,
  releaseFromNotes,
  shouldAutoShowWhatsNew,
} from "../src/lib/whats-new.ts";

const HOUSE_STYLE = `What's new in 0.9.0

0.9.0 is the release where the studio learns to keep a receipt. The rest of this framing sentence is left to the release page.

- **A receipt is a file, and the phone can see its age.** The body carries the technical record.
- **The journal gets a second key.** Another lead-in.

Verifying your download

| Asset | Size |
|-------|------|
| \`LifeQuest-0.9.0-setup.exe\` | 1 |

Built from commit \`abc1234\` on \`master\`.
`;

describe("release notes reader", () => {
  it("keeps the house style's framing sentence and bold headlines", () => {
    const parsed = parseReleaseNotes(HOUSE_STYLE);
    assert.equal(parsed.deck, "0.9.0 is the release where the studio learns to keep a receipt.");
    assert.equal(parsed.sections.length, 1);
    assert.equal(parsed.sections[0].title, "Highlights");
    assert.deepEqual(
      parsed.sections[0].items.map((item) => item.title),
      [
        "A receipt is a file, and the phone can see its age.",
        "The journal gets a second key.",
      ],
    );
    assert.equal(parsed.sections[0].items[0].detail, undefined);
    assert.equal(parsed.prose, undefined);
  });

  it("drops the verifying appendix instead of turning checksums into changes", () => {
    const parsed = parseReleaseNotes(HOUSE_STYLE);
    const text = JSON.stringify(parsed);
    assert.equal(text.includes("Verifying"), false);
    assert.equal(text.includes("LifeQuest-0.9.0-setup.exe"), false);
  });

  it("maps named headings to the three kinds and keeps their order", () => {
    const parsed = parseReleaseNotes(`## New

- **One.** first
- **Two.** second

## Improved

- **Three.** third

## Fixed

- **Four.** fourth
`);
    assert.deepEqual(
      parsed.sections.map((section) => section.kind),
      ["new", "improved", "fixed"],
    );
    assert.deepEqual(
      parsed.sections.map((section) => section.items.length),
      [2, 1, 1],
    );
  });

  it("reads a prose-only body as a deck and prose, and drops install instructions", () => {
    const parsed = parseReleaseNotes(`LifeQuest 0.4.0 — 2026-11-30

The studio sheet reaches the rest of the shell. Define and Plan now wear the same header and 2px panels.

Around the edges: Settings → Areas gains a create button, and the Dashboard opens task details.

The wiki that ships with this build describes 0.4.0 throughout.

Install \`LifeQuest-0.4.0-setup.exe\` (assisted, per-user).
`);
    assert.equal(parsed.deck, "The studio sheet reaches the rest of the shell.");
    assert.equal(parsed.sections.length, 0);
    assert.ok(
      (parsed.prose ?? []).some((line) => line.includes("Define and Plan")),
      `the prose lost the release's second sentence: ${JSON.stringify(parsed.prose)}`,
    );
    assert.equal(
      (parsed.prose ?? []).some((line) => line.includes("wiki that ships")),
      false,
      "the wiki note leaked into the panel",
    );
    assert.equal(
      (parsed.prose ?? []).some((line) => line.includes("Install")),
      false,
      "the install instruction leaked into the panel",
    );
  });

  it("never throws on junk, and answers nothing when there is nothing to read", () => {
    assert.deepEqual(parseReleaseNotes(""), { sections: [] });
    assert.deepEqual(parseReleaseNotes("   \n\n  "), { sections: [] });
    assert.equal(releaseFromNotes("0.9.0", ""), null);
    assert.equal(releaseFromNotes("0.9.0", "   "), null);
  });

  it("carries the feed's metadata onto the parsed release", () => {
    const release = releaseFromNotes("0.9.0", HOUSE_STYLE, {
      publishedAt: "2026-12-01T09:00:00Z",
      releaseUrl: "https://github.com/karmsheel/life-quest/releases/tag/v0.9.0",
    });
    assert.ok(release);
    assert.equal(release.version, "0.9.0");
    assert.equal(release.source, "notes");
    assert.equal(release.date, "2026-12-01T09:00:00Z");
    assert.equal(
      release.releaseUrl,
      "https://github.com/karmsheel/life-quest/releases/tag/v0.9.0",
    );
  });

  it("ships a curated entry for the build it is released in", () => {
    // The release the app is packaged as is the one the post-update panel opens
    // for, so this entry is not optional: without it, and with no release body
    // in `latest.yml`, an update would restart into silence.
    const { version } = JSON.parse(
      readFileSync(new URL("../package.json", import.meta.url), "utf8"),
    ) as { version: string };
    const release = curatedRelease(version);
    assert.ok(release, `no curated entry for ${version}`);
    assert.equal(release.version, version);
    assert.equal(release.source, "curated");
    assert.ok(release.sections.length >= 2);
    for (const section of release.sections) {
      assert.ok(section.items.length > 0, `${section.title} rendered empty`);
      for (const item of section.items) {
        assert.ok(item.title.length > 0);
        assert.ok((item.detail ?? "").length > 0, `${item.title} has no sentence`);
      }
    }
    assert.equal(curatedRelease("0.0.1"), null);
  });
});

describe("what's new timing", () => {
  it("opens only after a newer build replaces an older one", () => {
    assert.equal(
      shouldAutoShowWhatsNew({ previous: "0.3.6", current: "0.4.0", seen: null }),
      true,
    );
    assert.equal(
      shouldAutoShowWhatsNew({ previous: "0.4.0", current: "0.4.0", seen: null }),
      false,
    );
    assert.equal(
      shouldAutoShowWhatsNew({ previous: null, current: "0.4.0", seen: null }),
      false,
      "a fresh install has no update to announce",
    );
    assert.equal(
      shouldAutoShowWhatsNew({ previous: "0.4.0", current: "0.3.9", seen: null }),
      false,
      "a downgrade is not an update",
    );
    assert.equal(
      shouldAutoShowWhatsNew({ previous: "0.3.6", current: "0.4.0", seen: "0.4.0" }),
      false,
      "a dismissed version came back",
    );
    assert.equal(
      shouldAutoShowWhatsNew({ previous: "v0.3.6", current: "0.4.0", seen: null }),
      true,
    );
  });

  it("compares numeric components, not strings", () => {
    assert.equal(compareVersions("0.10.0", "0.9.0"), 1);
    assert.equal(compareVersions("0.4.0", "0.4.0"), 0);
    assert.equal(compareVersions("0.4.0-beta.1", "0.4.0"), -1);
    assert.equal(compareVersions("v0.4.0", "0.4.0"), 0);
    assert.equal(compareVersions("nope", "0.4.0"), null);
  });

  it("strips the inline marks the panel draws itself", () => {
    assert.equal(
      plainText("A **bold** word with `code` and a [link](https://example.com)."),
      "A bold word with code and a link.",
    );
  });

  it("formats a release date, and refuses a bad one", () => {
    assert.ok(formatReleaseDate("2026-11-30T10:18:59Z"));
    assert.equal(formatReleaseDate("not a date"), null);
    assert.equal(formatReleaseDate(null), null);
  });
});
