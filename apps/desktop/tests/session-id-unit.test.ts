import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isSafeSessionId } from "../shared/session-id.ts";

/**
 * The session-id grammar, on its own.
 *
 * A session id travels from the renderer to `hermes … sessions discard <id>`,
 * and `hermesSpawnSpec` sets `shell: true` on Windows because `hermes` there is
 * a `.cmd` shim: Node joins argv into one command line and cmd.exe parses it.
 * A `&`, a `|`, a quote or a `%…%` expansion inside the id is therefore a second
 * command, not an argument. The grammar is what stands between the two, so every
 * metacharacter class is pinned here rather than trusted to the caller.
 *
 * It also has to reject a leading `-`, which is not a shell risk but an option
 * risk: `--yes` handed to the CLI in the id's place would be read as a flag.
 */

describe("isSafeSessionId", () => {
  it("accepts the ids the host and the rigs actually mint", () => {
    for (const id of [
      "session-42",
      "sess-health-3",
      "01J8ZQ4W7M9K3P",
      "20261209T081210Z_abc123",
      "a",
      "A".repeat(128),
      "id.with.dots",
    ]) {
      assert.equal(isSafeSessionId(id), true, `${id} should be usable`);
    }
  });

  it("refuses the characters a cmd.exe command line honours", () => {
    for (const [id, why] of [
      ["abc & calc", "& chains a command"],
      ["abc && calc", "&& chains a command"],
      ["abc | calc", "| pipes"],
      ["abc > out.txt", "> redirects"],
      ['abc" & calc & "', 'quotes end the argv quoting'],
      ["abc%PATH%", "% expands an environment variable"],
      ["abc^&calc", "^ escapes into a metacharacter"],
      ["abc\ncalc", "a newline starts a new line"],
      ["abc\r\ndef", "CRLF does the same"],
      ["abc\tdef", "tabs are separators"],
      ["abc def", "a space splits one argv into two"],
      ["abc;calc", "; and , are argument delimiters, not id characters"],
      ["abc!PATH!", "! expands a variable when delayed expansion is on"],
    ] as const) {
      assert.equal(isSafeSessionId(id), false, `${JSON.stringify(id)} (${why}) must be refused`);
    }
  });

  it("refuses option and path shapes", () => {
    for (const [id, why] of [
      ["-p", "a leading dash is parsed as a flag"],
      ["--yes", "the CLI already has a --yes; an id must not add one"],
      ["../../etc/passwd", "traversal is never an id"],
      ["..", "no parent"],
      [".", "no dot"],
      ["domains/health", "no separators"],
      ["C:\\Windows", "no drive letters"],
    ] as const) {
      assert.equal(isSafeSessionId(id), false, `${JSON.stringify(id)} (${why}) must be refused`);
    }
  });

  it("refuses empty, over-long and non-string values", () => {
    for (const value of [
      "",
      "A".repeat(129),
      undefined,
      null,
      42,
      {},
      [],
      ["session-1"],
    ]) {
      assert.equal(isSafeSessionId(value as unknown), false, `${String(value)} must be refused`);
    }
  });

  it("is not merely a length or non-empty check", () => {
    // The old guard was "a string was handed in", which accepted every row of
    // the metacharacter table above. The shape has to be what refuses them.
    assert.equal(isSafeSessionId("abc&calc"), false);
    assert.equal(isSafeSessionId("abc-calc"), true);
  });
});
