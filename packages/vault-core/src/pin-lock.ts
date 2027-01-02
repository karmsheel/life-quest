import path from "node:path";
import { withFileLock } from "./file-lock.ts";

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
 * The shared keyed lock (`file-lock.ts`) is re-entrant, so a section holding
 * it across a read and the write that replaces it may call `setPins` inside
 * that section without queuing the nested call behind its own caller.
 */
function boardKey(root: string, domainSlug: string | null): string {
  // `\u0000` separates the parts; a slug can never contain it.
  return `${path.resolve(root)}\u0000pins\u0000${domainSlug ?? "\u0000overview"}`;
}

export function withPinBoardLock<T>(
  root: string,
  domainSlug: string | null,
  fn: () => Promise<T>,
): Promise<T> {
  return withFileLock(boardKey(root, domainSlug), fn);
}
