import { randomUUID } from "node:crypto";
import { app } from "electron";
import fs from "node:fs/promises";
import path from "node:path";
import { todayLocalIso as localIsoDate } from "@lifequest/vault-core/pure";

export type RecentEntry = {
  id: string;
  name: string;
  path: string;
  lastOpenedAt: string;
};

/**
 * Which agent a vault runs on. `hermesProfile` names a machine-local Hermes
 * profile, which is why this lives in app prefs and never in the vault: a vault
 * copied to another machine must not drag an agent's profile with it.
 *
 * A vault may hold SEVERAL Hermes agents. `hermesProfiles` is that roster and
 * `hermesProfile` is the one answering right now — always null or an element of
 * the roster. The roster is carried only when it says something the active
 * profile does not (two or more agents), so a vault with one agent keeps the
 * exact record every earlier version wrote, and an older prefs file whose only
 * fact is `hermesProfile` reads back as a one-agent roster.
 */
export type VaultAgentPrefs = {
  harness: "hermes" | "pi";
  hermesProfile: string | null;
  /** Every Hermes agent this vault holds; absent means "just `hermesProfile`". */
  hermesProfiles?: string[];
};

export type UserPrefs = {
  recent: RecentEntry[];
  activeDomainByVaultId: Record<string, string>;
  deadlineDismissedOnByVaultId: Record<string, string>;
  deadlineNotifiedOnByVaultId: Record<string, string>;
  /**
   * Each vault's agent choice, keyed by the vault's stable id. An absent entry
   * means a clean vault (Pi, no Hermes agent) — never "inherit the last one".
   */
  vaultAgents?: Record<string, VaultAgentPrefs>;
  /**
   * The one-time move of the pre-vault world (flat Pi chats, the single Hermes
   * profile) into the vault that was open at the upgrade. True once it has run.
   */
  vaultAgentsMigrated?: boolean;
  /**
   * The Hermes profile the companion runs on (see `companionUseProfile`).
   * Absent means the app's own `lifequest` profile, which is what every
   * install used before the picker existed — so an older prefs file keeps
   * behaving exactly as it did.
   */
  companionProfile?: string;
  /**
   * Which companion the studio talks to: the built-in one or the external
   * Hermes gateway. Absent means "never chosen", which the registry resolves by
   * asking whether Hermes is installed — so an existing install keeps working
   * and a fresh machine gets the built-in companion.
   */
  harness?: "hermes" | "pi";
};

const MAX_RECENT = 20;

function prefsPath(): string {
  return path.join(app.getPath("userData"), "recent.json");
}

const emptyPrefs = (): UserPrefs => ({
  recent: [],
  activeDomainByVaultId: {},
  deadlineDismissedOnByVaultId: {},
  deadlineNotifiedOnByVaultId: {},
});

/**
 * One stored binding, validated.
 *
 * `harness` says which agent the vault is answering with right now; a Hermes
 * profile may be bound without being chosen yet (the pill exists, the vault is
 * still on Pi), so the profile is kept independently of the harness. A Hermes
 * harness with no usable profile is not a Hermes agent at all, so that record
 * reads back as the clean default. Only this app writes these; the check is for
 * a file that was hand-edited or written by a future version.
 *
 * The roster and the active profile are settled together here, which is the one
 * place the two can be given the wrong relationship: an active profile that is
 * not in the roster means a prefs file that disagrees with itself, so the roster
 * wins and the first entry answers. A file with only `hermesProfile` — every
 * file written before a vault could hold more than one agent — reads back as a
 * one-agent roster, and one whose roster says nothing is dropped from the record
 * so a single-agent vault keeps the shape it has always had.
 */
function readVaultAgent(value: unknown): VaultAgentPrefs | null {
  if (!value || typeof value !== "object") return null;
  const record = value as {
    harness?: unknown;
    hermesProfile?: unknown;
    hermesProfiles?: unknown;
  };
  if (record.harness !== "hermes" && record.harness !== "pi") return null;
  const listed = Array.isArray(record.hermesProfiles)
    ? record.hermesProfiles
        .filter((name): name is string => typeof name === "string")
        .map((name) => name.trim())
        .filter((name) => name !== "")
    : [];
  const named =
    typeof record.hermesProfile === "string" && record.hermesProfile.trim()
      ? record.hermesProfile.trim()
      : null;
  const roster = [...new Set(listed)];
  if (roster.length === 0 && named) roster.push(named);
  const active = named && roster.includes(named) ? named : (roster[0] ?? null);
  if (record.harness === "hermes" && !active) return null;
  return roster.length > 1
    ? { harness: record.harness, hermesProfile: active, hermesProfiles: roster }
    : { harness: record.harness, hermesProfile: active };
}

function readVaultAgents(value: unknown): Record<string, VaultAgentPrefs> {
  const out: Record<string, VaultAgentPrefs> = {};
  if (!value || typeof value !== "object") return out;
  for (const [vaultId, record] of Object.entries(
    value as Record<string, unknown>,
  )) {
    const binding = readVaultAgent(record);
    if (binding) out[vaultId] = binding;
  }
  return out;
}

export async function loadPrefs(): Promise<UserPrefs> {
  try {
    const raw = await fs.readFile(prefsPath(), "utf8");
    const parsed = JSON.parse(raw) as Partial<UserPrefs>;
    return {
      recent: Array.isArray(parsed.recent) ? parsed.recent : [],
      activeDomainByVaultId:
        parsed.activeDomainByVaultId &&
        typeof parsed.activeDomainByVaultId === "object"
          ? parsed.activeDomainByVaultId
          : {},
      deadlineDismissedOnByVaultId:
        parsed.deadlineDismissedOnByVaultId &&
        typeof parsed.deadlineDismissedOnByVaultId === "object"
          ? parsed.deadlineDismissedOnByVaultId
          : {},
      deadlineNotifiedOnByVaultId:
        parsed.deadlineNotifiedOnByVaultId &&
        typeof parsed.deadlineNotifiedOnByVaultId === "object"
          ? parsed.deadlineNotifiedOnByVaultId
          : {},
      // Every field this reader drops is a field the next `updatePrefs` write
      // erases, and the profile choice is the one that hurts: the picker's
      // choice was written on switch and then read back as absent, so a relaunch
      // silently reverted the companion to `lifequest` — and any later write to
      // the same file (an active domain, a dismissed deadline) dropped it for
      // good. Read it, keep it.
      ...(typeof parsed.companionProfile === "string"
        ? { companionProfile: parsed.companionProfile }
        : {}),
      // Same rule as the profile: a field this reader drops is a field the next
      // write erases. The harness choice must survive an unrelated prefs write.
      ...(parsed.harness === "hermes" || parsed.harness === "pi"
        ? { harness: parsed.harness }
        : {}),
      // The same rule again, and this one loses agent bindings if broken: a
      // vault's claim on a Hermes profile must survive a lens or deadline write.
      ...(parsed.vaultAgents !== undefined
        ? { vaultAgents: readVaultAgents(parsed.vaultAgents) }
        : {}),
      ...(parsed.vaultAgentsMigrated === true
        ? { vaultAgentsMigrated: true }
        : {}),
    };
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") {
      return emptyPrefs();
    }
    throw e;
  }
}

/**
 * One chain per `recent.json`, the same rule `secrets.ts` keeps for its own
 * file.
 *
 * Every mutator below is a read-modify-write of the whole file: load the prefs,
 * change one field, write the rest back. Two that overlap — a vault open
 * recording itself as recent beside the lens it restores, or the companion
 * profile and its vault binding written one after the other — otherwise each
 * write a snapshot taken before the other's change, and the loser's field is
 * silently gone (a vault's Hermes agent binding, its saved lens, the harness
 * choice). The callers are spread across the vault queue, the harness registry
 * and the deadline checks, so the serialisation has to live here, at the file.
 *
 * Reads take no lock: the write publishes by atomic rename, so a reader sees
 * one whole snapshot, never half of an update.
 */
let prefsChain: Promise<unknown> = Promise.resolve();

function withPrefsLock<T>(work: () => Promise<T>): Promise<T> {
  const next = prefsChain.then(work, work);
  prefsChain = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

/**
 * Write the whole file, temp-and-rename, with the caller already holding the
 * chain (that is what keeps the temp name unique without a lock of its own).
 *
 * Windows can refuse the rename while a reader still holds the target open —
 * another process, an antivirus scanner — so the rename is retried a few times;
 * the temp file is complete and the retry is safe. A permanent refusal still
 * surfaces after the last attempt, and the temp file is removed either way.
 */
async function writePrefs(prefs: UserPrefs): Promise<void> {
  const file = prefsPath();
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${randomUUID()}.tmp`;
  await fs.writeFile(tmp, `${JSON.stringify(prefs, null, 2)}\n`, "utf8");
  const transient = new Set(["EPERM", "EBUSY", "EACCES"]);
  for (let attempt = 0; ; attempt += 1) {
    try {
      await fs.rename(tmp, file);
      return;
    } catch (e) {
      const code = (e as { code?: string }).code ?? "";
      if (!transient.has(code) || attempt >= 4) {
        await fs.rm(tmp, { force: true }).catch(() => undefined);
        throw e;
      }
      await new Promise((resolve) => setTimeout(resolve, 20 * (attempt + 1)));
    }
  }
}

/**
 * Read, change, write back — all inside the chain.
 *
 * `mutate` may await (the one-time adoption moves files before it records
 * itself), and the lock is held for the whole of it so the write that follows
 * is still the snapshot it changed.
 */
export function updatePrefs(
  mutate: (prefs: UserPrefs) => void | Promise<void>,
): Promise<UserPrefs> {
  return withPrefsLock(async () => {
    const prefs = await loadPrefs();
    await mutate(prefs);
    await writePrefs(prefs);
    return prefs;
  });
}

/** Touch or insert a recent vault entry (most-recent-first). */
export async function recordRecentVault(entry: {
  id: string;
  name: string;
  path: string;
}): Promise<void> {
  const next: RecentEntry = {
    id: entry.id,
    name: entry.name,
    path: entry.path,
    lastOpenedAt: new Date().toISOString(),
  };
  await updatePrefs((prefs) => {
    const filtered = prefs.recent.filter(
      (r) => r.id !== entry.id && r.path !== entry.path,
    );
    prefs.recent = [next, ...filtered].slice(0, MAX_RECENT);
  });
}

export async function listRecentVaults(): Promise<RecentEntry[]> {
  const prefs = await loadPrefs();
  return prefs.recent;
}

export async function getActiveDomain(vaultId: string): Promise<string | null> {
  const prefs = await loadPrefs();
  return prefs.activeDomainByVaultId[vaultId] ?? null;
}

export async function setActiveDomain(
  vaultId: string,
  slug: string | null,
): Promise<void> {
  await updatePrefs((prefs) => {
    if (slug === null) {
      delete prefs.activeDomainByVaultId[vaultId];
    } else {
      prefs.activeDomainByVaultId[vaultId] = slug;
    }
  });
}

export async function getDeadlineDismissedOn(vaultId: string): Promise<string | null> {
  const prefs = await loadPrefs();
  return prefs.deadlineDismissedOnByVaultId[vaultId] ?? null;
}

export async function setDeadlineDismissedOn(vaultId: string): Promise<void> {
  const today = localIsoDate();
  await updatePrefs((prefs) => {
    prefs.deadlineDismissedOnByVaultId[vaultId] = today;
  });
}

export async function getDeadlineNotifiedOn(vaultId: string): Promise<string | null> {
  const prefs = await loadPrefs();
  return prefs.deadlineNotifiedOnByVaultId[vaultId] ?? null;
}

export async function setDeadlineNotifiedOn(vaultId: string): Promise<void> {
  const today = localIsoDate();
  await updatePrefs((prefs) => {
    prefs.deadlineNotifiedOnByVaultId[vaultId] = today;
  });
}

/** The Hermes profile the companion runs on; null = the app's own `lifequest`. */
export async function getCompanionProfile(): Promise<string | null> {
  const prefs = await loadPrefs();
  const name = prefs.companionProfile?.trim();
  return name ? name : null;
}

export async function setCompanionProfile(name: string): Promise<void> {
  await updatePrefs((prefs) => {
    prefs.companionProfile = name;
  });
}

/** The companion the operator chose; null = never chosen, let the registry probe. */
export async function getHarnessId(): Promise<"hermes" | "pi" | null> {
  const prefs = await loadPrefs();
  return prefs.harness ?? null;
}

export async function setHarnessId(id: "hermes" | "pi"): Promise<void> {
  await updatePrefs((prefs) => {
    prefs.harness = id;
  });
}
