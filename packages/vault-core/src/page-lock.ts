import path from "node:path";
import { withFileLock } from "./file-lock.ts";

/**
 * One in-process lock per page file.
 *
 * Every page edit is a read-modify-write of the whole page JSON, and two
 * doors reach it: the companion's / connected agent's MCP tools (executed
 * straight from `executePageTool`, outside the vault write lane) and the
 * operator's IPC save (inside it). The atomic write keeps the bytes whole,
 * not the read: two overlapping writes each read the same page and the loser's
 * edit disappears while both calls answer success. The shared keyed file lock
 * keeps the read and the write together; the engine runs in one Electron main
 * process.
 */
export function withPageLock<T>(
  root: string,
  slug: string,
  pageId: string,
  fn: () => Promise<T>,
): Promise<T> {
  const key = `${path.resolve(root)}\u0000page\u0000${slug}\u0000${pageId}`;
  return withFileLock(key, fn);
}
