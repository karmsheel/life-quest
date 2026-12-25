// The agents a vault runs on.
//
// A vault is the profile that is loaded, and that includes its agent: which
// companion it uses and, for Hermes, which profile that companion runs on are
// the vault's choices, not the app's. The old app-level pickers meant a new
// vault inherited the previous vault's agent — the same Hermes profile, with the
// same memory, skills and knowledge — which is the cross-contamination this
// module ends.
//
// The binding lives in app prefs beside the other per-vault maps (see
// `recent-vaults.ts`), never in the vault: it names a machine-local Hermes
// profile, and a vault copied to another machine must not drag an agent with it.
//
// One companion per vault. A vault starts on Pi; the operator may add one
// Hermes agent (a fresh profile seeded on use, or an existing profile reused with
// a warning that its memory is shared). Reuse is never the default.
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { Result } from "@lifequest/vault-core";
import {
  PROFILE_NAME,
  hermesRoot,
  isSafeProfileName,
  listHermesProfiles,
  readHermesProfileAvatar,
} from "./companion-profile.ts";
import {
  findHermesDesktopConnection,
  loadHermesDesktopConnections,
} from "./hermes-desktop-connections.ts";
import {
  discoverRemoteHermesProfiles,
  provisionRemoteMcpServer,
  removeRemoteMcpServer,
  type RemoteDiscoveredProfile,
} from "./hermes-remote-transport.ts";
import {
  isRemoteProfileRef,
  isSafeHermesProfileRef,
  parseHermesProfileRef,
} from "../shared/hermes-profile-ref.ts";
import {
  loadPrefs,
  setHarnessId,
  updatePrefs,
  type VaultAgentPrefs,
} from "./recent-vaults.ts";
import {
  adoptLegacyPiSessions,
  hasLegacyPiSessions,
} from "./harness/pi-sessions.ts";
import type { HarnessId } from "./harness/types.ts";
import {
  currentVaultScope,
  onVaultScopeChanged,
  type VaultScope,
} from "./vault-scope.ts";

/** Which agent a vault runs on. `hermesProfile` is null while it has none. */
export type VaultAgentBinding = VaultAgentPrefs;

/** Where a discovered Hermes profile lives. */
export type VaultAgentSource = {
  kind: "local" | "ssh" | "remote";
  connectionId: string;
  label: string;
  host?: string;
  url?: string;
};

/**
 * One Hermes profile the operator could bind, with the vaults it already works on.
 * A profile is the agent itself — a name, a home on disk (or on a remote Hermes
 * Desktop connection), and the face it has in Hermes Desktop — so the roster can
 * draw the agent the operator already knows by sight rather than a letter.
 */
export type VaultAgentProfile = {
  /** Local profile slug (`coder`) or remote ref (`remote:<connectionId>:<profile>`). */
  name: string;
  /** Bare profile slug on its host (`coder`, `default`). */
  profileName?: string;
  /** Human-readable display name reported by Hermes Desktop, if any. */
  displayName?: string | null;
  path: string;
  isDefault: boolean;
  hasSoul: boolean;
  hasConfig: boolean;
  /**
   * The other vaults already bound to this profile. A non-empty list is what
   * the reuse warning names: memory, skills and knowledge will be shared.
   */
  usedBy: { vaultId: string; vaultName: string }[];
  /** Whether Hermes Desktop has a picture for this profile. */
  hasAvatar: boolean;
  /**
   * That picture as a small PNG `data:` URL, or null when the profile has none.
   * Resized in the main process so the roster is not handed a 4 MB bitmap.
   */
  avatarDataUrl: string | null;
  /** Absent or `kind: "local"` for profiles on this machine; `ssh`/`remote` for remote machines. */
  source?: VaultAgentSource;
};

/** What Settings → Agents in this vault reads in one call. */
export type VaultAgentsState = {
  vaultId: string | null;
  binding: VaultAgentBinding;
  installedProfiles: VaultAgentProfile[];
  vaultOpen: boolean;
  /** Saved Hermes Desktop remote connections that could not be reached during the last scan. */
  remoteConnectionErrors?: { connectionId: string; label: string; error: string }[];
};

/** "Create a new agent for this vault" or "use an existing agent". */
export type VaultAgentAddInput = {
  mode?: "fresh" | "existing";
  name?: string;
  profile?: string;
  /** Areas chosen in the Add confirmation modal (used to scope auto-wired remote MCP grants). */
  domains?: string[];
  /** Make the agent just added the one this vault answers with. */
  activate?: boolean;
  /** Replace the vault's active agent with this one (the older wording). */
  replace?: boolean;
};

/** What the renderer hears when the agent for the open vault is (re)applied. */
export type CompanionHarnessChanged = {
  harness: HarnessId;
  vaultId: string | null;
};

const MAX_PROFILE_NAME = 64;

const cleanBinding = (): VaultAgentBinding => ({ harness: "pi", hermesProfile: null });

/**
 * The Hermes agents a vault holds, in the order they were added.
 *
 * The active profile is included; a record that names only `hermesProfile` — a
 * prefs file from before a vault could hold more than one agent — reads back as
 * a one-agent roster. Names that could not safely stand in a path segment are
 * dropped rather than repaired: this list is written to disk and used to build
 * `profiles/<name>` paths.
 */
export function hermesProfilesOf(
  binding: VaultAgentBinding | null | undefined,
): string[] {
  if (!binding) return [];
  const listed = Array.isArray(binding.hermesProfiles) ? binding.hermesProfiles : [];
  const candidates =
    listed.length > 0 ? listed : binding.hermesProfile ? [binding.hermesProfile] : [];
  const out: string[] = [];
  for (const name of candidates) {
    const trimmed = typeof name === "string" ? name.trim() : "";
    if (!trimmed || !isSafeHermesProfileRef(trimmed) || out.includes(trimmed)) continue;
    out.push(trimmed);
  }
  return out;
}

/**
 * A binding built from a roster and the agent answering for it.
 *
 * The roster is stored only when it holds more than one agent: a one-agent vault
 * then reads back exactly the record every earlier version of the app wrote, and
 * nothing that compares a binding to `{harness, hermesProfile}` has to learn a
 * new field. `active` must be in `roster` (or null for a vault with no agent).
 */
function bindingOf(
  harness: HarnessId,
  roster: string[],
  active: string | null,
): VaultAgentBinding {
  // Insertion order is the roster's order, which is what the operator sees: an
  // agent that becomes active keeps its place rather than jumping to the front.
  const profiles =
    active && !roster.includes(active) ? [...roster, active] : [...roster];
  return profiles.length > 1
    ? { harness, hermesProfile: active, hermesProfiles: profiles }
    : { harness, hermesProfile: active };
}

/**
 * The binding with `profile` answering for the vault, added to the roster when
 * it is not there yet.
 *
 * The one place a profile becomes the active agent, so the roster and the active
 * field cannot be moved apart: pick an agent in the dock, add one in Settings, or
 * choose a profile in the companion picker, and the vault ends up with the same
 * shape — the profile in the roster, the roster's active entry pointing at it.
 */
export function withActiveHermesProfile(
  binding: VaultAgentBinding,
  profile: string,
): VaultAgentBinding {
  const name = typeof profile === "string" ? profile.trim() : "";
  if (!name || !isSafeHermesProfileRef(name)) return binding;
  const roster = hermesProfilesOf(binding);
  return bindingOf(
    binding.harness,
    roster.includes(name) ? roster : [...roster, name],
    name,
  );
}

function normalise(record: VaultAgentPrefs | null | undefined): VaultAgentBinding {
  if (!record) return cleanBinding();
  const harness: HarnessId = record.harness === "hermes" ? "hermes" : "pi";
  const roster = hermesProfilesOf(record);
  const named = record.hermesProfile?.trim();
  const active = named && roster.includes(named) ? named : (roster[0] ?? null);
  // A Hermes harness without a profile is not an agent the vault can answer
  // with; it reads back as the clean default rather than as Hermes on nothing.
  if (harness === "hermes" && !active) return cleanBinding();
  return bindingOf(harness, roster, active);
}

// The binding of the open vault, kept so a synchronous question ("does this
// vault offer Hermes in the switcher?") does not have to wait on a prefs read.
let cached: VaultAgentBinding | null = null;
let cachedVaultId: string | null = null;

// A switch moves the answer to a different vault; this cache belongs to the one
// it was read for.
onVaultScopeChanged((scope) => {
  if (scope?.id !== cachedVaultId) {
    cached = null;
    cachedVaultId = null;
  }
});

/**
 * The open vault's binding, if it has been read yet.
 *
 * For synchronous callers only — the harness switcher's filter. A null answer
 * means "not read for this vault yet", never "clean vault".
 */
export function currentVaultAgentBinding(): VaultAgentBinding | null {
  return cached && cachedVaultId === currentVaultScope()?.id ? cached : null;
}

/**
 * The app-level binding, read only before a vault exists (the setup screen).
 * `effectiveHarness` is the harness the registry resolved at boot, so an install
 * that never chose one still reads back the agent it is actually running.
 */
async function legacyBinding(effectiveHarness?: HarnessId): Promise<VaultAgentBinding> {
  const prefs = await loadPrefs();
  const harness: HarnessId =
    effectiveHarness ?? (prefs.harness === "hermes" ? "hermes" : "pi");
  const profile = prefs.companionProfile?.trim();
  return normalise({
    harness,
    hermesProfile: harness === "hermes" ? profile || PROFILE_NAME : null,
  });
}

/**
 * A vault's agent. An absent entry materialises the clean default (Pi, no
 * Hermes agent); the read never writes, so asking cannot change a vault.
 */
export async function getVaultAgentBinding(
  vaultId: string | null,
): Promise<VaultAgentBinding> {
  if (vaultId === null) return legacyBinding();
  if (cached && cachedVaultId === vaultId) return cached;
  const prefs = await loadPrefs();
  const binding = normalise(prefs.vaultAgents?.[vaultId]);
  cached = binding;
  cachedVaultId = vaultId;
  return binding;
}

export async function setVaultAgentBinding(
  vaultId: string,
  next: VaultAgentBinding,
): Promise<void> {
  const binding = normalise(next);
  await updatePrefs((prefs) => {
    prefs.vaultAgents = { ...(prefs.vaultAgents ?? {}), [vaultId]: binding };
  });
  cached = binding;
  cachedVaultId = vaultId;
}

/**
 * Remember the operator's companion choice in the place that owns it: the open
 * vault's binding, or the app-level prefs before a vault exists (the setup
 * screen, and the one-time adoption). The registry calls this before it swaps
 * the active agent.
 *
 * Hermes is not a choice in a vault that has no Hermes agent, so a switch to it
 * there is not remembered: binding a profile is the explicit "use an agent" step
 * and must not happen by accident.
 */
export async function persistHarnessChoice(harness: HarnessId): Promise<void> {
  const scope = currentVaultScope();
  if (!scope) {
    await setHarnessId(harness);
    return;
  }
  const binding = await getVaultAgentBinding(scope.id);
  if (harness === "hermes" && !binding.hermesProfile) return;
  await setVaultAgentBinding(scope.id, { ...binding, harness });
}

/** What the adopting vault inherits, decided before its own open is recorded. */
export type LegacyAdoption = {
  /** The app already had chats, a recent vault, or an agent choice. */
  legacyInstall: boolean;
  /** The harness the registry resolved at boot — the install's effective choice. */
  effectiveHarness?: HarnessId;
};

/**
 * Whether there is a pre-vault world to adopt.
 *
 * Called BEFORE the opening vault is recorded as recent: after that, every
 * install looks like it had a previous vault, and a fresh install whose machine
 * happens to have Hermes on PATH would bind the shared `lifequest` agent on its
 * very first open — the default reuse the operator ruled out. Each vault starts
 * clean; reusing an agent is always the explicit "use an existing agent" step.
 */
export async function detectLegacyInstall(): Promise<boolean> {
  const prefs = await loadPrefs();
  if (prefs.recent.length > 0) return true;
  if (prefs.harness !== undefined || prefs.companionProfile !== undefined) {
    return true;
  }
  return hasLegacyPiSessions();
}

/**
 * The one-time move of the pre-vault world into the vault that is open now.
 *
 * Before this change chats and agents followed the app: Pi's flat
 * `pi-sessions/*.json` and the single Hermes profile. The vault open at the
 * upgrade keeps them, so nothing is lost; every other vault starts clean.
 *
 * `legacyInstall` is the install's own history, captured before this open; a
 * fresh install gets a clean Pi binding and no files are moved, because there is
 * nothing of its own to keep. For a real legacy install, `effectiveHarness` is
 * the harness the registry resolved at boot — an install that never chose one
 * was resolved by probing this machine, and that answer is the install's
 * effective choice. A Pi vault records no Hermes profile even when the old app
 * remembered one: reusing that agent later is the explicit "use an existing
 * agent" step, never a silent migration.
 */
export async function adoptLegacyVaultDataOnce(
  openedVaultId: string,
  adoption: LegacyAdoption = { legacyInstall: false },
): Promise<void> {
  // Read, decide and write inside the chain: a second open landing while this
  // one moves files must see the flag once it is set, not race the write that
  // sets it. The unlocked peek first is only to skip the write on every open
  // after the first.
  if ((await loadPrefs()).vaultAgentsMigrated) return;
  const written = await updatePrefs(async (prefs) => {
    if (prefs.vaultAgentsMigrated) return;
    const legacyHarness: HarnessId =
      adoption.effectiveHarness ??
      (prefs.harness === "hermes" ? "hermes" : "pi");
    const legacyProfile = prefs.companionProfile?.trim();
    const binding = adoption.legacyInstall
      ? normalise({
          harness: legacyHarness,
          hermesProfile:
            legacyHarness === "hermes" ? legacyProfile || PROFILE_NAME : null,
        })
      : cleanBinding();
    if (adoption.legacyInstall) {
      await adoptLegacyPiSessions(openedVaultId);
    }
    prefs.vaultAgents = { ...(prefs.vaultAgents ?? {}), [openedVaultId]: binding };
    prefs.vaultAgentsMigrated = true;
  });
  const adopted = written.vaultAgents?.[openedVaultId];
  if (adopted) {
    cached = normalise(adopted);
    cachedVaultId = openedVaultId;
  }
}

/**
 * Make the open vault's binding the running one, on vault open.
 *
 * "The bound profile" is not copied into module state here: `companion.ts`
 * reads the open vault's binding when it needs the profile, so the vault is the
 * single source of truth and there is no second copy to go stale. Applying the
 * harness is awaited (it is module state plus one prefs read); the agent's
 * `ensure` is fired in the background by the registry, so a gateway that is slow
 * — or refuses to start — is a status the operator can read, never a reason to
 * keep the previous vault's chats or to fail the open.
 */
export async function applyVaultAgentBinding(scope: VaultScope): Promise<void> {
  const binding = await getVaultAgentBinding(scope.id);
  // The registry reads this module (it persists the operator's switch and
  // publishes the change), so importing it statically would close a cycle.
  // This is the only call site that needs it, and it runs long after both
  // modules are loaded.
  const { applyHarnessSelection } = await import("./harness/facade.ts");
  await applyHarnessSelection(binding.harness);
}

/** The open vault's folder name, for a generated profile name. */
async function vaultNameOf(scope: VaultScope): Promise<string> {
  const prefs = await loadPrefs();
  const recent = prefs.recent.find((entry) => entry.id === scope.id);
  const named = recent?.name?.trim();
  return named || path.basename(scope.rootPath) || "vault";
}

function slugify(value: string): string {
  const slug = value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32)
    .replace(/-+$/g, "");
  return slug || "vault";
}

/** The vault's id, short enough to live in a profile name. */
function shortVaultId(vaultId: string): string {
  const short = vaultId.replace(/[^a-zA-Z0-9]/g, "").slice(0, 8).toLowerCase();
  return short || randomUUID().replace(/-/g, "").slice(0, 8);
}

/**
 * `lifequest-<vault slug>-<vault id>`, never an installed profile's name.
 *
 * The vault's identity is the suffix on purpose: a fresh profile is this vault's
 * agent, and the name says which vault. If an installed profile somehow already
 * has the name, random characters are appended rather than adopting it — a
 * generated name must never bind a profile that already has memory.
 */
function freshProfileName(
  vaultName: string,
  vaultId: string,
  taken: Set<string>,
): string {
  const base = `lifequest-${slugify(vaultName)}-${shortVaultId(vaultId)}`.slice(
    0,
    MAX_PROFILE_NAME,
  );
  let candidate = base.replace(/-+$/g, "");
  while (taken.has(candidate) || !isSafeProfileName(candidate)) {
    candidate = `${base.slice(0, MAX_PROFILE_NAME - 7)}-${randomUUID()
      .replace(/-/g, "")
      .slice(0, 6)}`;
  }
  return candidate;
}

/**
 * Bind a Hermes agent to the open vault.
 *
 * `fresh` names a profile that does not exist yet; the companion's existing
 * `ensure` seeds it (SOUL, MCP entry, eager tool search) the first time it is
 * used, exactly as it does for the app's own `lifequest` profile. `existing`
 * binds an installed profile — the only path by which two vaults share an agent,
 * which is why the caller has to see the warning first.
 *
 * The agent is APPENDED to the vault's roster. A vault that already had an agent
 * keeps answering with it unless the caller asks for this one to take over
 * (`activate`, or the older `replace`): adding a second agent to a vault is a
 * roster change, and moving the vault off the agent it is talking to is a
 * separate decision the operator makes in the switcher. The harness is left
 * alone for the same reason — on a clean vault that is still Pi, so a reload
 * keeps the vault on the companion it was on.
 */
export async function addHermesAgentToVault(
  input: VaultAgentAddInput,
): Promise<Result<VaultAgentBinding>> {
  const scope = currentVaultScope();
  if (!scope) return { ok: false, error: "No vault is open" };
  const request = (input ?? {}) as {
    mode?: unknown;
    name?: unknown;
    profile?: unknown;
    domains?: unknown;
    activate?: unknown;
    replace?: unknown;
  };
  const root = hermesRoot(process.env, os.homedir());
  const installed = await listHermesProfiles(root);
  const taken = new Set(installed.map((profile) => profile.name));
  const requestedDomains = Array.isArray(request.domains)
    ? request.domains.filter((slug): slug is string => typeof slug === "string" && slug.trim() !== "")
    : undefined;

  let profile: string;
  let sshRemoteProvision: {
    connectionId: string;
    connectionLabel: string;
    remoteProfile: string;
  } | null = null;

  if (request.mode === "existing") {
    const requested =
      typeof request.profile === "string" ? request.profile.trim() : "";
    const parsed = parseHermesProfileRef(requested);
    if (!parsed) {
      return { ok: false, error: `Not a usable profile name: "${requested}"` };
    }
    if (parsed.kind === "remote") {
      const conn = await findHermesDesktopConnection(root, parsed.connectionId);
      if (!conn) {
        return {
          ok: false,
          error: `No saved Hermes Desktop connection named "${parsed.connectionId}".`,
        };
      }
      profile = requested;
      if (conn.kind === "ssh") {
        sshRemoteProvision = {
          connectionId: conn.id,
          connectionLabel: conn.label,
          remoteProfile: parsed.profile,
        };
      }
    } else {
      if (!taken.has(requested)) {
        return {
          ok: false,
          error: `No installed Hermes profile named "${requested}".`,
        };
      }
      profile = requested;
    }
  } else if (request.mode === "fresh") {
    const requested =
      typeof request.name === "string" ? request.name.trim() : "";
    if (requested) {
      if (!isSafeProfileName(requested)) {
        return {
          ok: false,
          error: `Not a usable profile name: "${requested}"`,
        };
      }
      if (taken.has(requested)) {
        return {
          ok: false,
          error: `A Hermes profile named "${requested}" already exists.`,
        };
      }
      profile = requested;
    } else {
      profile = freshProfileName(await vaultNameOf(scope), scope.id, taken);
    }
  } else {
    return { ok: false, error: "Unknown agent mode" };
  }

  const current = await getVaultAgentBinding(scope.id);
  const roster = hermesProfilesOf(current);
  const listed = roster.includes(profile) ? roster : [...roster, profile];
  const activate = request.activate === true || request.replace === true;
  const active = activate || !current.hermesProfile ? profile : current.hermesProfile;
  const binding = bindingOf(current.harness, listed, active);
  await setVaultAgentBinding(scope.id, binding);

  // Remote SSH agents get an auto-wired, scoped read-only MCP grant on the
  // Invite door (never the vault's master companion token). Best-effort wire
  // onto the remote profile if the tunnel is already open; `companionEnsure`
  // refreshes it whenever the agent connects.
  if (sshRemoteProvision) {
    try {
      const vault = await import("./vault-service.ts");
      const provisioned = await vault.connectedAgentsProvisionRemote({
        profileRef: profile,
        displayName: `${sshRemoteProvision.remoteProfile} (${sshRemoteProvision.connectionLabel})`,
        ...(requestedDomains ? { domainSlugs: requestedDomains } : {}),
      });
      if (provisioned.ok) {
        void provisionRemoteMcpServer(
          root,
          sshRemoteProvision.connectionId,
          sshRemoteProvision.remoteProfile,
          provisioned.value.bearer,
        ).catch(() => undefined);
      }
    } catch {
      // The agent is still added for chat; MCP wiring retries on connect.
    }
  }

  return { ok: true, value: binding };
}

/**
 * Take a Hermes agent away from the open vault.
 *
 * With a `profileName`, only that agent leaves the roster: the vault keeps the
 * others, and if the one removed was the one answering, the next remaining agent
 * takes over — or Pi does, when none are left. Without a name, every Hermes agent
 * leaves and the vault falls back to Pi, which is the behaviour Settings has
 * always had for a one-agent vault.
 *
 * The binding is applied when the agent answering actually changed, so the
 * switcher and the dock cannot keep pointing at an agent this vault no longer
 * has. Removing an agent the vault was not using is a roster edit, not a switch,
 * and does not restart anything.
 */
export async function removeHermesAgentFromVault(
  profileName?: string,
): Promise<Result<VaultAgentBinding>> {
  const scope = currentVaultScope();
  if (!scope) return { ok: false, error: "No vault is open" };
  const current = await getVaultAgentBinding(scope.id);
  const requested = typeof profileName === "string" ? profileName.trim() : "";
  const root = hermesRoot(process.env, os.homedir());
  const cleanupRemote = async (refs: string[]) => {
    const remotes = refs.filter((ref) => isRemoteProfileRef(ref));
    if (remotes.length === 0) return;
    const vault = await import("./vault-service.ts");
    for (const ref of remotes) {
      await vault.connectedAgentsRevokeRemote(ref).catch(() => undefined);
      const parsed = parseHermesProfileRef(ref);
      if (parsed?.kind === "remote") {
        await removeRemoteMcpServer(root, parsed.connectionId, parsed.profile).catch(
          () => undefined,
        );
      }
    }
  };
  if (!requested) {
    const prevRoster = hermesProfilesOf(current);
    const binding = cleanBinding();
    await setVaultAgentBinding(scope.id, binding);
    await cleanupRemote(prevRoster);
    await applyVaultAgentBinding(scope);
    return { ok: true, value: binding };
  }
  const roster = hermesProfilesOf(current);
  const remaining = roster.filter((name) => name !== requested);
  if (remaining.length === roster.length) {
    return {
      ok: false,
      error: `This vault has no Hermes agent named "${requested}".`,
    };
  }
  const wasAnswering = current.hermesProfile === requested;
  const active = wasAnswering ? (remaining[0] ?? null) : current.hermesProfile;
  const harness: HarnessId = active ? current.harness : "pi";
  const binding = bindingOf(harness, remaining, active);
  await setVaultAgentBinding(scope.id, binding);
  await cleanupRemote([requested]);
  if (wasAnswering) await applyVaultAgentBinding(scope);
  return { ok: true, value: binding };
}

/**
 * Make one of the vault's own Hermes agents the one it answers with.
 *
 * Only an agent already in the roster can be made active: switching is a move
 * between agents the vault has, and adding one is the explicit step that puts it
 * in the roster. The running agent is not touched here — the registry owns the
 * switch and calls this before it brings the agent up, which keeps the persisted
 * choice and the running choice from being written by two different owners.
 */
export async function setActiveHermesProfile(
  profileName: string,
): Promise<Result<VaultAgentBinding>> {
  const scope = currentVaultScope();
  if (!scope) return { ok: false, error: "No vault is open" };
  const requested = typeof profileName === "string" ? profileName.trim() : "";
  if (!isSafeHermesProfileRef(requested)) {
    return { ok: false, error: `Not a usable profile name: "${requested}"` };
  }
  const current = await getVaultAgentBinding(scope.id);
  if (!hermesProfilesOf(current).includes(requested)) {
    return {
      ok: false,
      error: `This vault has no Hermes agent named "${requested}".`,
    };
  }
  const binding = withActiveHermesProfile(current, requested);
  await setVaultAgentBinding(scope.id, binding);
  return { ok: true, value: binding };
}

/** Last remote discovery snapshot so Settings reads stay instant between explicit scans. */
let cachedRemoteProfiles: RemoteDiscoveredProfile[] = [];
let cachedRemoteErrors: { connectionId: string; label: string; error: string }[] = [];

/**
 * Every installed local profile plus remote profiles discovered from Hermes
 * Desktop's `gateway-connections.json`, with the vaults each one already works on.
 *
 * `usedBy` counts a vault that HOLDS the profile, not only one that is answering
 * with it: an agent sitting in a vault's roster still shares its memory, skills
 * and knowledge, so the reuse warning has to name that vault.
 */
export async function listReusableProfiles(
  vaultId: string | null,
  options: { probeRemote?: boolean } = {},
): Promise<VaultAgentProfile[]> {
  const root = hermesRoot(process.env, os.homedir());
  const profiles = await listHermesProfiles(root);
  if (options.probeRemote) {
    try {
      const remote = await discoverRemoteHermesProfiles(root);
      cachedRemoteProfiles = remote.profiles;
      cachedRemoteErrors = remote.connectionErrors;
    } catch {
      cachedRemoteProfiles = [];
      cachedRemoteErrors = [];
    }
  } else {
    // Drop cached rows whose connection was removed from Hermes Desktop.
    const { connections } = await loadHermesDesktopConnections(root);
    const liveIds = new Set(connections.map((c) => c.id));
    cachedRemoteProfiles = cachedRemoteProfiles.filter((row) =>
      liveIds.has(row.connectionId),
    );
    cachedRemoteErrors = cachedRemoteErrors.filter((row) =>
      liveIds.has(row.connectionId),
    );
  }
  const prefs = await loadPrefs();
  const bindings = prefs.vaultAgents ?? {};
  const nameOf = (id: string) =>
    prefs.recent.find((entry) => entry.id === id)?.name ?? id;
  const usedByOf = (ref: string) =>
    Object.entries(bindings)
      .filter(
        ([id, binding]) =>
          id !== vaultId && hermesProfilesOf(normalise(binding)).includes(ref),
      )
      .map(([id]) => ({ vaultId: id, vaultName: nameOf(id) }));

  const out: VaultAgentProfile[] = [];
  for (const profile of profiles) {
    out.push({
      name: profile.name,
      profileName: profile.name,
      path: profile.path,
      isDefault: profile.isDefault,
      hasSoul: profile.hasSoul,
      hasConfig: profile.hasConfig,
      hasAvatar: profile.hasAvatar,
      avatarDataUrl: await hermesProfileAvatarDataUrl(profile.name),
      usedBy: usedByOf(profile.name),
      source: {
        kind: "local",
        connectionId: "local",
        label: "This device",
      },
    });
  }
  for (const remote of cachedRemoteProfiles) {
    out.push({
      name: remote.ref,
      profileName: remote.profile,
      displayName: remote.displayName,
      path: remote.host ? `ssh://${remote.host}/${remote.profile}` : (remote.url ?? remote.ref),
      isDefault: remote.isDefault,
      hasSoul: remote.hasSoul,
      hasConfig: remote.hasConfig,
      hasAvatar: remote.hasAvatar,
      avatarDataUrl: null,
      usedBy: usedByOf(remote.ref),
      source: {
        kind: remote.connectionKind,
        connectionId: remote.connectionId,
        label: remote.connectionLabel,
        ...(remote.host ? { host: remote.host } : {}),
        ...(remote.url ? { url: remote.url } : {}),
      },
    });
  }
  return out;
}

/**
 * Every Hermes agent this machine has — plus every remote profile reachable
 * through Hermes Desktop's saved connections — as the "add an agent" picker reads it.
 */
export async function discoverHermesProfiles(): Promise<
  Result<VaultAgentProfile[]>
> {
  try {
    return {
      ok: true,
      value: await listReusableProfiles(currentVaultScope()?.id ?? null, {
        probeRemote: true,
      }),
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** The largest avatar edge the roster is handed, in pixels. */
const AVATAR_MAX_PX = 256;

/**
 * Avatar data URLs already read, keyed by profile home and name.
 *
 * The roster asks for these on every Settings load and on every harness
 * summary, and a profile's picture does not change while the app runs — so the
 * read and the resize happen once per profile per launch. A profile whose avatar
 * is replaced on disk picks it up on the next launch.
 */
const avatarCache = new Map<string, string | null>();

/**
 * A profile's avatar as a small PNG `data:` URL, or null when it has none.
 *
 * Read from Hermes Desktop's own `assets/avatar.*` (see
 * `readHermesProfileAvatar`), then downscaled to at most 256 px in the main
 * process: the roster draws these at 24–40 px, and shrinking them here keeps a
 * multi-megabyte bitmap off the IPC boundary. The resize is best effort — a
 * picture `nativeImage` cannot decode is still a picture, so the original bytes
 * are returned rather than nothing.
 */
export async function hermesProfileAvatarDataUrl(
  profileName: string,
): Promise<string | null> {
  const name = typeof profileName === "string" ? profileName.trim() : "";
  if (!isSafeProfileName(name)) return null;
  const root = hermesRoot(process.env, os.homedir());
  const key = `${root}\0${name}`;
  if (avatarCache.has(key)) return avatarCache.get(key) ?? null;
  const raw = await readHermesProfileAvatar(root, name);
  const value = raw ? await downscaleAvatar(raw) : null;
  avatarCache.set(key, value);
  return value;
}

async function downscaleAvatar(dataUrl: string): Promise<string> {
  try {
    const { nativeImage } = await import("electron");
    const comma = dataUrl.indexOf(",");
    if (comma < 0) return dataUrl;
    const bytes = Buffer.from(dataUrl.slice(comma + 1), "base64");
    const image = nativeImage.createFromBuffer(bytes);
    if (image.isEmpty()) return dataUrl;
    const size = image.getSize();
    const longest = Math.max(size.width, size.height);
    if (longest <= AVATAR_MAX_PX) return dataUrl;
    const scale = AVATAR_MAX_PX / longest;
    const resized = image.resize({
      width: Math.max(1, Math.round(size.width * scale)),
      height: Math.max(1, Math.round(size.height * scale)),
      quality: "good",
    });
    const png = resized.toPNG();
    if (!png || png.byteLength === 0) return dataUrl;
    return `data:image/png;base64,${png.toString("base64")}`;
  } catch {
    // Electron is not there (a plain Node test) or the picture is undecodable:
    // the original data URL is still a usable avatar.
    return dataUrl;
  }
}

/** The renderer's one read for Settings → Agents in this vault. */
export async function vaultAgentsState(
  activeHarness?: HarnessId,
): Promise<VaultAgentsState> {
  const scope = currentVaultScope();
  const vaultId = scope?.id ?? null;
  return {
    vaultId,
    binding: vaultId
      ? await getVaultAgentBinding(vaultId)
      : await legacyBinding(activeHarness),
    installedProfiles: await listReusableProfiles(vaultId),
    vaultOpen: scope !== null,
    ...(cachedRemoteErrors.length > 0
      ? { remoteConnectionErrors: [...cachedRemoteErrors] }
      : {}),
  };
}

// ── The push to the renderer ──────────────────────────────────────────

const harnessChangedListeners = new Set<
  (payload: CompanionHarnessChanged) => void
>();

/** Returns the unsubscribe. */
export function onHarnessChanged(
  listener: (payload: CompanionHarnessChanged) => void,
): () => void {
  harnessChangedListeners.add(listener);
  return () => {
    harnessChangedListeners.delete(listener);
  };
}

/**
 * Tell every window the agent for the open vault is now this one.
 *
 * A vault open applies its binding without the renderer asking, so a studio
 * already on screen has to hear that "the companion" is a different agent — the
 * harness id can move while neither agent's status does. A vault switch itself
 * is carried by the vault snapshot; this event is only about the agent.
 */
export function publishHarnessChanged(payload: CompanionHarnessChanged): void {
  for (const listener of [...harnessChangedListeners]) {
    try {
      listener(payload);
    } catch {
      // One broken listener must not keep the others from hearing it.
    }
  }
}
