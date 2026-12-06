/**
 * The machine half of a phone's credential.
 *
 * A vault records which phones are paired, so Settings can list them and a
 * restored vault still knows its devices. That record alone cannot be what
 * authorises a phone: anything that can write one file in the vault — a synced
 * copy, a backup, a compromised renderer — could add a row whose `tokenHash`
 * is the hash of a secret it chose, then present that secret as a phone. A
 * phone answers pending decisions and drives the companion, so that is a
 * remote control, not a list entry.
 *
 * So the cookie must match BOTH: a row in the vault AND a record here, written
 * at pair time into `userData/phone-devices.json` (0600, atomic). The vault row
 * is the list; this file is the lock. Losing this file costs a re-pair, which is
 * the correct trade — a vault that moves to a new machine does not carry the
 * ability to answer decisions with it.
 */
import crypto from "node:crypto";
import fs from "node:fs/promises";
import { atomicWriteFile } from "@lifequest/vault-core";

/** A paired phone's record is tiny; this only stops an unbounded file. */
const MAX_RECORDS = 64;

export type PhoneMachineDevices = {
  /** Whether this machine paired this device with exactly this token hash. */
  holds(id: string, tokenHash: string): Promise<boolean>;
  /** Record a device at pair time. Throws when it cannot be written. */
  remember(id: string, tokenHash: string): Promise<void>;
  /** Drop a device's record. A no-op when it is already gone. */
  forget(id: string): Promise<void>;
};

type FileRow = { id: string; tokenHash: string; pairedAt: string };
type FileShape = { schemaVersion: 1; devices: FileRow[] };

function isRow(value: unknown): value is FileRow {
  if (!value || typeof value !== "object") return false;
  const row = value as Record<string, unknown>;
  return (
    typeof row.id === "string" && row.id.length > 0 && typeof row.tokenHash === "string"
  );
}

/** Constant-time when the shapes allow, false otherwise. */
function sameHash(a: string, b: string): boolean {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

/**
 * Writes are serialised per process: two phones pairing at once must not
 * read-modify-write over each other and lose a record.
 */
let tail: Promise<unknown> = Promise.resolve();
function serialised<T>(fn: () => Promise<T>): Promise<T> {
  const run = tail.then(fn, fn);
  tail = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

export function createPhoneMachineDevices(filePath: string): PhoneMachineDevices {
  async function readRows(): Promise<FileRow[]> {
    try {
      const parsed = JSON.parse(await fs.readFile(filePath, "utf8")) as Partial<FileShape>;
      return Array.isArray(parsed?.devices) ? parsed.devices.filter(isRow) : [];
    } catch {
      // Absent or unreadable: no phone is authorised on this machine. Fail
      // closed — a corrupt file must not become a wildcard.
      return [];
    }
  }

  async function writeRows(rows: FileRow[]): Promise<void> {
    const body: FileShape = { schemaVersion: 1, devices: rows.slice(0, MAX_RECORDS) };
    await atomicWriteFile(filePath, `${JSON.stringify(body, null, 2)}\n`);
  }

  return {
    async holds(id, tokenHash) {
      if (!id || !tokenHash) return false;
      try {
        const row = (await readRows()).find((entry) => entry.id === id);
        return !!row && sameHash(row.tokenHash, tokenHash);
      } catch {
        return false;
      }
    },

    async remember(id, tokenHash) {
      if (!id || !tokenHash) throw new Error("A device id and token hash are required");
      await serialised(async () => {
        const rows = (await readRows()).filter((row) => row.id !== id);
        rows.unshift({ id, tokenHash, pairedAt: new Date().toISOString() });
        await writeRows(rows);
      });
    },

    async forget(id) {
      if (!id) return;
      await serialised(async () => {
        const rows = await readRows();
        const next = rows.filter((row) => row.id !== id);
        if (next.length === rows.length) return;
        await writeRows(next);
      });
    },
  };
}
