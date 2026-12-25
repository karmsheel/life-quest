import fs from "node:fs/promises";
import { atomicWriteFile } from "./atomic-write.ts";
import { fileLockKey, withFileLock } from "./file-lock.ts";
import { assertNoSymlinkLeaf, assertPhysicalContainment } from "./paths.ts";

/**
 * A transactional whole-file JSON store backed by `withFileLock` and
 * `atomicWriteFile`.
 *
 * Whole-file JSON configs and registries used to couple locking, reading,
 * parsing, and atomic writing by hand in every module — leaving it easy for
 * one new mutator to forget the lock and silently clobber concurrent edits.
 * `createJsonStore` makes the lock part of the write primitive itself:
 *
 *  - `read()` takes no lock (writers publish by atomic rename, so readers see
 *    one whole snapshot) and returns `fallback()` only on `ENOENT`; malformed
 *    JSON or unreadable bytes throw instead of silently overwriting data.
 *  - `transact(mutate)` holds `withFileLock` across read → mutate →
 *    `atomicWriteFile`. Returning `{ skip: true, result }` leaves disk
 *    untouched (e.g. validation refusal or no-op).
 *  - `write(next)` publishes under the same lock.
 *  - `withLock(fn)` runs custom work (such as deletes or side-effects) on the
 *    same re-entrant lock key.
 */

export type JsonStoreOptions<T> = {
  /** Absolute path to the JSON file, or a lazy getter (e.g. Electron userData). */
  path: string | (() => string);
  /** Value returned when the file does not exist yet (`ENOENT`). */
  fallback: () => T;
  /** Coerce/validate parsed JSON into `T`. Defaults to returning the parsed value as `T`. */
  parse?: (raw: unknown) => T;
  /**
   * Optional recovery for corrupt/unreadable files (non-ENOENT errors).
   * Omitted by default so damaged stores fail closed rather than silently
   * overwriting bytes on the next `transact`.
   */
  onCorrupt?: (error: unknown) => T;
  /** Custom lock key. Defaults to `fileLockKey(resolvedPath)`. */
  lockKey?: string | (() => string);
  /** Custom serializer. Defaults to 2-space pretty JSON with a trailing newline. */
  serialize?: (value: T) => string;
  /** When set, enforces physical vault containment + symlink checks on read and write. */
  vaultRoot?: string;
};

export type JsonTransactOutcome<T, R> =
  | { skip: true; result: R }
  | { skip?: false; next: T; result?: R };

export type JsonStore<T> = {
  read(): Promise<T>;
  transact<R = T>(
    mutate: (current: T) => Promise<JsonTransactOutcome<T, R>> | JsonTransactOutcome<T, R>,
  ): Promise<R>;
  write(next: T): Promise<void>;
  withLock<R>(fn: () => Promise<R>): Promise<R>;
};

function defaultSerialize<T>(value: T): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

export function createJsonStore<T>(options: JsonStoreOptions<T>): JsonStore<T> {
  const resolvePath = (): string =>
    typeof options.path === "function" ? options.path() : options.path;

  const resolveKey = (): string => {
    if (options.lockKey === undefined) return fileLockKey(resolvePath());
    return typeof options.lockKey === "function" ? options.lockKey() : options.lockKey;
  };

  const serialize = options.serialize ?? defaultSerialize;

  async function readSnapshot(): Promise<T> {
    const target = resolvePath();
    if (options.vaultRoot) {
      await assertPhysicalContainment(options.vaultRoot, target, "read");
      await assertNoSymlinkLeaf(target);
    }
    let rawText: string;
    try {
      rawText = await fs.readFile(target, "utf8");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") {
        return options.fallback();
      }
      if (options.onCorrupt) return options.onCorrupt(e);
      throw e;
    }
    try {
      const parsed: unknown = JSON.parse(rawText);
      return options.parse ? options.parse(parsed) : (parsed as T);
    } catch (e) {
      if (options.onCorrupt) return options.onCorrupt(e);
      throw e;
    }
  }

  async function writeUnlocked(next: T): Promise<void> {
    const target = resolvePath();
    if (options.vaultRoot) {
      await assertPhysicalContainment(options.vaultRoot, target, "write");
    }
    await atomicWriteFile(target, serialize(next));
  }

  return {
    read: readSnapshot,

    transact<R = T>(
      mutate: (current: T) => Promise<JsonTransactOutcome<T, R>> | JsonTransactOutcome<T, R>,
    ): Promise<R> {
      return withFileLock(resolveKey(), async () => {
        const current = await readSnapshot();
        const outcome = await mutate(current);
        if (outcome.skip === true) {
          return outcome.result;
        }
        await writeUnlocked(outcome.next);
        return ("result" in outcome && outcome.result !== undefined
          ? outcome.result
          : outcome.next) as R;
      });
    },

    write(next: T): Promise<void> {
      return withFileLock(resolveKey(), () => writeUnlocked(next));
    },

    withLock<R>(fn: () => Promise<R>): Promise<R> {
      return withFileLock(resolveKey(), fn);
    },
  };
}
