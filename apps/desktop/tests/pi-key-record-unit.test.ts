import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  decodePiKeyRecord,
  encodePiKeyRecord,
  safeStorageIsReal,
} from "../shared/pi-key-record.ts";

/**
 * What `pi-endpoint.key` holds, and when `safeStorage` counts as a seal.
 *
 * The binding has to travel inside the encrypted record: a binding kept in a
 * separate plaintext file can be deleted alongside an endpoint edit, which
 * silently rebinds a stored key to another host.
 */
describe("the sealed Pi key record", () => {
  it("carries the key and the endpoint it was entered for together", () => {
    const plain = encodePiKeyRecord(" https://api.openai.com/v1 ", "sk-test");
    assert.deepEqual(decodePiKeyRecord(plain), {
      key: "sk-test",
      endpoint: "https://api.openai.com/v1",
    });
  });

  it("reads a legacy key sealed on its own as unbound", () => {
    assert.deepEqual(decodePiKeyRecord("sk-legacy"), {
      key: "sk-legacy",
      endpoint: null,
    });
  });

  it("refuses an empty file or a record with no key", () => {
    assert.equal(decodePiKeyRecord(""), null);
    assert.equal(decodePiKeyRecord("{}"), null);
    assert.equal(decodePiKeyRecord(JSON.stringify({ endpoint: "https://x/v1" })), null);
    assert.equal(decodePiKeyRecord(JSON.stringify({ key: "   " })), null);
  });
});

describe("when safeStorage is a real seal", () => {
  it("treats Linux basic_text as no encryption, whatever Electron reports", () => {
    assert.equal(safeStorageIsReal(true, "linux", "basic_text"), false);
    assert.equal(safeStorageIsReal(true, "linux", "gnome_libsecret"), true);
    assert.equal(safeStorageIsReal(true, "linux", undefined), true);
    assert.equal(safeStorageIsReal(true, "win32", null), true);
    assert.equal(safeStorageIsReal(false, "linux", "gnome_libsecret"), false);
  });
});
