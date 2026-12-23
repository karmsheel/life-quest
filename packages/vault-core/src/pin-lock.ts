import path from "node:path";
import { AsyncLocalStorage } from "node:async_hooks";

/**
 * One in-process lock per pin board file.
 *
 * A board is a whole-document JSON (`domains/<slug>/pins.json`, `pins.json` at
 * the vault root for Overview), and almost every change to it is a
 * read-modify-write: `writeViewAndPin` reads the pins, places the new card and
 * writes the whole list back; so do `applyViewDecision` on approval and
 * `deletePage` when it strips its page pin. Two doors reach the file: the
 * operator's IPC writes (serialised by the vault lane) and the companion's /
 * connected agent's MCP tools (executed straight from `executeViewTool`,
 * outside that lane). Without a lock the second read starts before the first
 * write lands, both callers answer success, and the loser's pin is gone.
 *
 * The lock is RE-ENTRANT for the same board within one async call chain: a
 * section holding it across a read and the write that replaces it calls
 * `setPins` inside that section, and a plain mutex would queue the nested
 * call behind its own caller forever. `AsyncLocalStorage` carries "which
 * boards this call chain already holds" so nested entry runs at once.
 */
const boardLocks = new Map<string, Promise<unknown>>();
const heldBoards = new AsyncLocalStorage<ReadonlySet<string>>();

function boardKey(root: string, domainSlug: string | null): string {
  // `\u0000` separates the two parts; a slug can never contain it.
  return `${path.resolve(root)}\u0000${domainSlug ?? "\u0000overview"}`;
}

export function withPinBoardLock<T>(
  root: string,
  domainSlug: string | null,
  fn: () => Promise<T>,
): Promise<T> {
  const key = boardKey(root, domainSlug);
  const held = heldBoards.getStore();
  if (held?.has(key)) return fn();
  const previous = boardLocks.get(key) ?? Promise.resolve();
  const enter = (): Promise<T> =>
    heldBoards.run(new Set([...(held ?? []), key]), fn);
  // Chain onto the previous holder regardless of how it settled, so a failed
  // section does not poison every later one.
  const run = previous.then(enter, enter);
  const tail = run.then(
    () => undefined,
    () => undefined,
  );
  boardLocks.set(key, tail);
  void tail.then(() => {
    if (boardLocks.get(key) === tail) boardLocks.delete(key);
  });
  return run;
}
