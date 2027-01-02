import { AsyncLocalStorage } from "node:async_hooks";
import path from "node:path";
import { invalidateVaultCacheSearch } from "./vault-cache.ts";

/**
 * The vault's shared fair read/write coordinator.
 *
 * Every door that touches a vault in the main process — the renderer's IPC
 * handlers (`vault-service.ts`), the companion and connected agents' MCP tools
 * (`map-tools.ts`), and the phone door (`phone-door.ts`) — shares one fair
 * FIFO read/write lane per resolved vault root:
 *
 *  - **reads run concurrently** — a burst of reads starts together;
 *  - **writes run strictly one at a time**, waiting for every active read to
 *    drain first;
 *  - **the queue is FIFO across both** — a read queued behind a pending write
 *    starts after that write finishes, never before it, so every read sees
 *    every write queued ahead of it and reads cannot starve a writer;
 *  - **re-entrant per call chain** — a write section that calls a helper asking
 *    for the same vault's read or write lane enters immediately instead of
 *    deadlocking, and a read section re-entering read does the same. Asking to
 *    upgrade an active read into a write on the same lane fails loudly rather
 *    than hanging forever;
 *  - **bounded** — a vault's entry is removed from the map as soon as its queue
 *    drains, so switching vaults or running tests leaves nothing behind.
 */

type LaneMode = "read" | "write";
type Ticket = { kind: LaneMode; start: () => void };

export type FairRwLane = {
  read<T>(fn: () => Promise<T>): Promise<T>;
  write<T>(fn: () => Promise<T>): Promise<T>;
  isIdle(): boolean;
};

export function createFairRwLane(onIdle?: () => void): FairRwLane {
  const held = new AsyncLocalStorage<LaneMode>();
  const tickets: Ticket[] = [];
  let activeReads = 0;
  let writeRunning = false;
  let pumping = false;

  function isIdle(): boolean {
    return tickets.length === 0 && activeReads === 0 && !writeRunning;
  }

  function pump(): void {
    if (pumping) return;
    pumping = true;
    try {
      while (tickets.length > 0) {
        const head = tickets[0]!;
        if (head.kind === "write") {
          if (writeRunning || activeReads > 0) return;
          tickets.shift();
          writeRunning = true;
          head.start();
          return;
        }
        if (writeRunning) return;
        tickets.shift();
        activeReads += 1;
        head.start();
      }
    } finally {
      pumping = false;
    }
    if (isIdle()) onIdle?.();
  }

  function schedule<T>(kind: LaneMode, fn: () => Promise<T>): Promise<T> {
    const current = held.getStore();
    if (current === "write") {
      return fn();
    }
    if (current === "read") {
      if (kind === "read") return fn();
      return Promise.reject(
        new Error("Cannot upgrade vault read lane to write lane inside an active read"),
      );
    }

    return new Promise<T>((resolve, reject) => {
      const settle = (): void => {
        if (kind === "write") writeRunning = false;
        else activeReads -= 1;
        pump();
      };
      tickets.push({
        kind,
        start: () => {
          let result: Promise<T>;
          try {
            result = held.run(kind, fn);
          } catch (error) {
            settle();
            reject(error);
            return;
          }
          result.then(
            (value) => {
              settle();
              resolve(value);
            },
            (error: unknown) => {
              settle();
              reject(error);
            },
          );
        },
      });
      pump();
    });
  }

  return {
    read: <T>(fn: () => Promise<T>) => schedule("read", fn),
    write: <T>(fn: () => Promise<T>) => schedule("write", fn),
    isIdle,
  };
}

const vaultLanes = new Map<string, FairRwLane>();

function laneForVault(root: string): FairRwLane {
  const key = path.resolve(root);
  const existing = vaultLanes.get(key);
  if (existing) return existing;
  const lane = createFairRwLane(() => {
    if (vaultLanes.get(key) === lane) vaultLanes.delete(key);
  });
  vaultLanes.set(key, lane);
  return lane;
}

/** Run a read-only vault operation on the vault's shared fair read lane. */
export function withVaultRead<T>(root: string, fn: () => Promise<T>): Promise<T> {
  return laneForVault(root).read(fn);
}

/**
 * Run a mutating vault operation on the vault's shared exclusive write lane.
 *
 * After the write resolves, the palette's derived search index is cleared so
 * the next query rebuilds from disk. The renderer's own writes set a dirty flag
 * in `vault-service.ts`, but an agent tool call, a phone edit or an approved
 * Decision lands straight on the engine — without this, a page or note an agent
 * created, renamed or deleted stayed absent (or stale) in the palette until the
 * window next gained focus. A vault whose palette was never opened has no cache
 * file and pays nothing (invalidation never creates one). A write that throws
 * leaves the index as it was.
 */
export function withVaultWrite<T>(root: string, fn: () => Promise<T>): Promise<T> {
  return laneForVault(root).write(async () => {
    const result = await fn();
    try {
      await invalidateVaultCacheSearch(root);
    } catch {
      // The derived index is not a source of truth; a failed clear must never
      // turn a write that already landed into a reported failure.
    }
    return result;
  });
}
