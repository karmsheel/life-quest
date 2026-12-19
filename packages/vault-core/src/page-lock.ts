import path from "node:path";

/**
 * One in-process lock per page file.
 *
 * Every page edit is a read-modify-write of the whole page JSON, and two
 * doors reach it: the companion's / connected agent's MCP tools (executed
 * straight from `executePageTool`, outside the vault write lane) and the
 * operator's IPC save (inside it). The atomic write keeps the bytes whole,
 * not the read: two overlapping writes each read the same page and the loser's
 * edit disappears while both calls answer success. An async mutex keyed by the
 * resolved vault root plus the page's address is enough — the engine runs in
 * one Electron main process — and every path that loads, mutates and writes a
 * page takes it.
 */
const pageLocks = new Map<string, Promise<unknown>>();

export function withPageLock<T>(
  root: string,
  slug: string,
  pageId: string,
  fn: () => Promise<T>,
): Promise<T> {
  const key = `${path.resolve(root)}\u0000${slug}\u0000${pageId}`;
  const previous = pageLocks.get(key) ?? Promise.resolve();
  // Chain onto the previous holder regardless of how it settled, so a failed
  // section does not poison every later one.
  const run = previous.then(fn, fn);
  const tail = run.then(
    () => undefined,
    () => undefined,
  );
  pageLocks.set(key, tail);
  void tail.then(() => {
    if (pageLocks.get(key) === tail) pageLocks.delete(key);
  });
  return run;
}
