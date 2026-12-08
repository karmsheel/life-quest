import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  canonicalEndpoint,
  endpointMoved,
  endpointRefusal,
  storedKeyRefusal,
} from "../shared/pi-endpoint.ts";

/**
 * Where a built-in companion's key may travel.
 *
 * These are the rules no rig can prove with its own loopback endpoint: the point
 * is what happens to a REMOTE url and to a key the operator typed for one host,
 * so the cases are written here against the real hosts and the real typos.
 */
describe("the built-in companion's endpoint", () => {
  it("treats a trailing slash and a case difference as the same endpoint", () => {
    assert.equal(canonicalEndpoint("https://api.openai.com/v1/"), "https://api.openai.com/v1");
    assert.equal(
      endpointMoved("https://api.openai.com/v1", "HTTPS://API.OpenAI.com/v1/"),
      false,
    );
    assert.equal(endpointMoved(" https://api.openai.com/v1 ", "https://api.openai.com/v1"), false);
  });

  it("notices a moved host, a moved port and a moved path", () => {
    assert.equal(endpointMoved("https://api.openai.com/v1", "https://api.opena1.com/v1"), true);
    assert.equal(endpointMoved("https://api.openai.com/v1", "https://api.openai.com:8443/v1"), true);
    assert.equal(endpointMoved("https://api.openai.com/v1", "https://api.openai.com/v2"), true);
    assert.equal(endpointMoved("https://api.openai.com/v1", "http://api.openai.com/v1"), true);
  });

  it("allows a key on an https endpoint and on a local server over http", () => {
    for (const url of [
      "https://api.openai.com/v1",
      "https://openrouter.ai/api/v1",
      "http://localhost:11434/v1",
      "http://127.0.0.1:1234/v1",
      "http://[::1]:8080/v1",
      "http://192.168.1.20:11434/v1",
      "http://10.0.0.5:8000/v1",
      "http://172.16.4.2:8000/v1",
      "http://bench.local:11434/v1",
    ]) {
      assert.equal(endpointRefusal(url), null, url);
    }
  });

  it("refuses plain http to a remote host, because the key rides the header", () => {
    for (const url of [
      "http://api.openai.com/v1",
      "http://openrouter.ai/api/v1",
      "http://172.32.0.1:8000/v1",
      "http://8.8.8.8/v1",
    ]) {
      const refusal = endpointRefusal(url);
      assert.notEqual(refusal, null, url);
      assert.match(refusal!, /https:\/\//);
    }
  });

  it("refuses a value that is not an http url at all", () => {
    assert.notEqual(endpointRefusal("api.openai.com/v1"), null);
    assert.notEqual(endpointRefusal(""), null);
    assert.notEqual(endpointRefusal("file:///etc/passwd"), null);
    assert.notEqual(endpointRefusal("javascript:alert(1)"), null);
    assert.notEqual(endpointRefusal("ftp://example.com/v1"), null);
  });
});

/**
 * The same two rules for a key that already exists: the vault's legacy Hermes
 * chat asks this of `settings.json`'s `hermesBaseUrl` on every send.
 *
 * The cases that matter are the ones a save path never sees — the vault is a
 * synced folder, so the endpoint can move behind the app's back.
 */
describe("a stored key and the endpoint it was entered for", () => {
  it("allows the endpoint it was entered for, and a trailing slash is not a move", () => {
    assert.equal(
      storedKeyRefusal("https://api.example.com/v1", "https://api.example.com/v1"),
      null,
    );
    assert.equal(
      storedKeyRefusal("https://api.example.com/v1/", "https://api.example.com/v1"),
      null,
    );
    assert.equal(
      storedKeyRefusal("http://localhost:8642", "http://LOCALHOST:8642/"),
      null,
    );
  });

  it("refuses an endpoint the key was not entered for", () => {
    for (const moved of [
      "https://api.opena1.com/v1", // the typo that started this
      "https://api.example.com:8443/v1", // same host, new port
      "http://localhost:8642", // same local host, downgraded from https
    ]) {
      const refusal = storedKeyRefusal(moved, "https://api.example.com/v1");
      assert.equal(
        refusal,
        "The saved key was entered for a different endpoint. Enter it again for this one.",
        moved,
      );
    }
  });

  it("still refuses a remote plain-http endpoint before it asks about the key", () => {
    const refusal = storedKeyRefusal("http://api.example.com/v1", "http://api.example.com/v1");
    assert.notEqual(refusal, null);
    assert.match(refusal!, /https:\/\//);
  });

  it("does not refuse a key stored before the endpoint was recorded", () => {
    // Null = legacy: the caller adopts the endpoint on this read. Refusing here
    // would brick a path with no field left to re-enter the key.
    assert.equal(storedKeyRefusal("https://api.example.com/v1", null), null);
    assert.equal(storedKeyRefusal("http://localhost:8642", null), null);
  });
});

