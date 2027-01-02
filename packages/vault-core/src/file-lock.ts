import { AsyncLocalStorage } from "node:async_hooks";
import path from "node:path";

/**
 * One in-process write lock per key.
 *
 * Almost every store in the vault and in app userData is a whole-file
 * read-modify-write reached by two doors: the operator's IPC path (serialised
 * by the vault queue) and an MCP tool, a phone door or a background pass that
 * runs outside that queue. An atomic write keeps the bytes whole, not the
 * read: two overlapping sections each read the same snapshot, the later write
 * wins, and the loser's change is silently gone while both calls answer
 * success. Every store used to carry its own private promise chain for that
 * reason — one per store, added each time a race was found. This is that
 * chain, once.
 *
 * - **Keyed** by an opaque string. Pass the resolved file path (plus a tag when
 *   several files share a root, e.g. `fileLockKey(root) + "\u0000assets"`) so
 *   two different files never wait on each other.
 * - **Never poisoned**: a section chains onto the previous holder regardless
 *   of how it settled, so one failed write does not wedge every later one.
 * - **Re-entrant** for the same key inside one async call chain: a section
 *   that holds the lock across a read and the write that replaces it may call
 *   a helper that takes the same lock (the pin board's `setPins` inside
 *   `writeViewAndPin`), and a plain mutex would queue the nested call behind
 *   its own caller forever. `AsyncLocalStorage` carries the keys this call
 *   chain already holds.
 * - **Bounded**: the map entry is dropped once its chain drains, so a
 *   long-lived app does not accumulate one promise per file it ever touched.
 */
const chains = new Map<string, Promise<unknown>>();
const held = new AsyncLocalStorage<ReadonlySet<string>>();

export function withFileLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const alreadyHeld = held.getStore();
  if (alreadyHeld?.has(key)) return fn();
  const previous = chains.get(key) ?? Promise.resolve();
  const enter = (): Promise<T> => held.run(new Set([...(alreadyHeld ?? []), key]), fn);
  const run = previous.then(enter, enter);
  const tail = run.then(
    () => undefined,
    () => undefined,
  );
  chains.set(key, tail);
  void tail.then(() => {
    if (chains.get(key) === tail) chains.delete(key);
  });
  return run;
}

/** The lock key for one file: resolved so two spellings of a path share it. */
export function fileLockKey(filePath: string): string {
  return path.resolve(filePath);
}
