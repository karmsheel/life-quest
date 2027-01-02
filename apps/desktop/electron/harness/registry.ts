/**
 * Which companion the studio is talking to.
 *
 * The choice belongs to the vault: a session belongs to the harness that made
 * it, and a vault is the profile that is loaded, so a new vault never inherits
 * the previous vault's agent. The binding itself lives in app prefs beside the
 * other per-vault maps (`vault-agents.ts`); this module owns the running choice
 * — the active harness, its status, and the switch.
 *
 * Neither harness module is imported statically: `pi-harness` carries the
 * agent SDKs (`openai`, `typebox`, `pi-ai`, `pi-mcp`) and `hermes-harness`
 * carries the external companion. Both are loaded through dynamic `import()`
 * the first time a harness has to answer, so the boot bundle (and every launch
 * that never opens the agent) skips them.
 */
import os from "node:os";
import type { AgentHarness } from "./agent-harness.ts";
import { hermesRoot, resolveHermesCli } from "../companion-profile.ts";
import { loadHermesDesktopConnections } from "../hermes-desktop-connections.ts";
import { parseHermesProfileRef } from "../../shared/hermes-profile-ref.ts";
import { readPiSettings } from "./pi-settings.ts";
import { getHarnessId } from "../recent-vaults.ts";
import {
  currentVaultAgentBinding,
  hermesProfileAvatarDataUrl,
  hermesProfilesOf,
  persistHarnessChoice,
  publishHarnessChanged,
  setActiveHermesProfile,
} from "../vault-agents.ts";
import { currentVaultScope } from "../vault-scope.ts";
import { lastHarnessStatus, publishHarnessStatus, setHarnessFallbackNote } from "./status-bus.ts";
import {
  engineOfChoice,
  profileOfChoice,
  type AgentChoiceId,
  type HarnessId,
  type HarnessStatus,
  type HarnessSummary,
  type HarnessTurnCapabilities,
} from "./types.ts";

/**
 * Hermes until the app decides otherwise.
 *
 * Hydration below is main-process boot's job, and a module that calls the
 * facade directly — a rig bundling the companion path, a test harness — never
 * runs that boot. Those callers were written against the external companion, so
 * the unhydrated answer has to be the one they were written for. A fresh
 * machine without the CLI changes this at boot, in `loadHarnessSelection`.
 */
let active: HarnessId = "hermes";
let hydrated = false;

/** Real harness instances, once their dynamic import has resolved. */
const loadedHarnesses = new Map<HarnessId, AgentHarness>();
/** In-flight dynamic imports, so concurrent callers share one load. */
const loadingHarnesses = new Map<HarnessId, Promise<AgentHarness>>();

function loadHarness(id: HarnessId): Promise<AgentHarness> {
  const ready = loadedHarnesses.get(id);
  if (ready) return Promise.resolve(ready);
  const pending = loadingHarnesses.get(id);
  if (pending) return pending;
  const load =
    id === "hermes"
      ? import("./hermes-harness.ts").then((mod) => mod.hermesHarness)
      : import("./pi-harness.ts").then((mod) => mod.piHarness);
  const tracked = load.then(
    (harness) => {
      loadedHarnesses.set(id, harness);
      loadingHarnesses.delete(id);
      return harness;
    },
    (error: unknown) => {
      loadingHarnesses.delete(id);
      throw error;
    },
  );
  loadingHarnesses.set(id, tracked);
  return tracked;
}

function defaultStatus(id: HarnessId): HarnessStatus {
  return id === "hermes" ? { kind: "needs_install" } : { kind: "needs_setup" };
}

function defaultStatusMessage(id: HarnessId, status: HarnessStatus): string {
  if (id === "hermes" && status.kind === "needs_install") {
    return "The agent needs the Hermes CLI on your PATH. Install Hermes, then press Recheck in Settings › Hermes.";
  }
  if (id === "pi" && status.kind === "needs_setup") {
    return "The built-in companion needs an endpoint and a model.";
  }
  return "The companion is not ready yet.";
}

/**
 * A harness facade that defers loading its module until a method is called.
 *
 * The exported API is unchanged — `activeHarness()` still returns an
 * `AgentHarness` synchronously — but the heavy module behind it is only
 * imported on the first real use. Sync accessors (`status`, `statusMessage`)
 * answer with the harness's boot default until its module is loaded; any real
 * status only exists after `ensure()` has loaded and run it.
 */
function lazyHarness(id: HarnessId): AgentHarness {
  const resolve = () => loadHarness(id);
  return {
    id,
    displayName: id === "hermes" ? "Hermes" : "Pi",
    kind: id === "hermes" ? "external" : "embedded",
    ensure: async () => (await resolve()).ensure(),
    status: () => {
      const harness = loadedHarnesses.get(id);
      return harness ? harness.status() : defaultStatus(id);
    },
    statusMessage: (status) => {
      const harness = loadedHarnesses.get(id);
      return harness ? harness.statusMessage(status) : defaultStatusMessage(id, status);
    },
    shutdown: async () => {
      let harness = loadedHarnesses.get(id);
      if (!harness) {
        const pending = loadingHarnesses.get(id);
        if (!pending) return;
        harness = await pending.catch(() => undefined);
      }
      if (harness) await harness.shutdown();
    },
    listSessions: async (options) => (await resolve()).listSessions(options),
    createSession: async (title) => (await resolve()).createSession(title),
    sessionMessages: async (sessionId) => (await resolve()).sessionMessages(sessionId),
    patchSession: async (sessionId, patch) =>
      (await resolve()).patchSession(sessionId, patch),
    deleteSession: async (sessionId) => (await resolve()).deleteSession(sessionId),
    setSessionModel: async (sessionId, model) =>
      (await resolve()).setSessionModel(sessionId, model),
    openSession: async () => (await resolve()).openSession(),
    modelCatalog: async () => (await resolve()).modelCatalog(),
    chatStream: async (request, onEvent) => (await resolve()).chatStream(request, onEvent),
    approve: async (runId, requestId, allow) =>
      (await resolve()).approve(runId, requestId, allow),
    stopRun: async (runId) => (await resolve()).stopRun(runId),
    steerRun: async (runId, text) => (await resolve()).steerRun(runId, text),
  };
}

const byId: Record<HarnessId, AgentHarness> = {
  hermes: lazyHarness("hermes"),
  pi: lazyHarness("pi"),
};

export function activeHarness(): AgentHarness {
  return byId[active];
}

export function activeHarnessId(): HarnessId {
  return active;
}

/**
 * Read the stored choice once.
 *
 * An operator who has never chosen gets whichever companion this machine can
 * actually run: Hermes if the CLI is installed (the app they already have),
 * the built-in one otherwise (the app that works on a fresh machine). Defaulting
 * everyone to the new one would move a working install onto a setup screen.
 */
export async function loadHarnessSelection(): Promise<HarnessId> {
  if (hydrated) return active;
  hydrated = true;
  try {
    const stored = await getHarnessId();
    if (stored === "hermes" || stored === "pi") {
      // A stored Hermes is only usable while its CLI is here. A machine that
      // lost it — an uninstall, a profile copied from another computer — must
      // not open onto a companion that cannot start: Pi answers, and Hermes
      // stays bound to its vault so reconnecting is a switch, not a re-add.
      if (stored === "hermes") {
        try {
          const hasLocalCli = Boolean(
            await resolveHermesCli(process.env, os.homedir()),
          );
          const hasRemoteConnections = hasLocalCli
            ? false
            : (
                await loadHermesDesktopConnections(
                  hermesRoot(process.env, os.homedir()),
                )
              ).connections.length > 0;
          if (!hasLocalCli && !hasRemoteConnections) {
            active = "pi";
            return active;
          }
        } catch {
          active = "pi";
          return active;
        }
      }
      active = stored;
      return active;
    }
  } catch {
    // An unreadable prefs file falls through to the probe.
  }
  // Pi is the app's main agent. The one exception is a machine that already has
  // Hermes working and no Pi endpoint configured: landing such an operator on
  // Pi's setup screen would take a working app away from them, so the existing
  // install keeps the companion it has until they choose Pi.
  try {
    const configuredPi = (await readPiSettings()).model.trim() !== "";
    const cli = await resolveHermesCli(process.env, os.homedir());
    active = configuredPi || !cli ? "pi" : "hermes";
  } catch {
    active = "pi";
  }
  return active;
}

/**
 * The Hermes agents the open vault holds, or [] when it holds none.
 *
 * Hermes is not a choice in a vault with no Hermes agent: the switcher omits it
 * (`harnessSummaries`), and a direct bridge call has to be answered the same way.
 * Honouring one would leave the running harness saying Hermes while the vault's
 * binding says Pi — a state nothing in the app can show or repair. Before a vault
 * exists (the setup screen) both engines are the operator's to choose.
 */
function vaultHermesProfiles(): string[] {
  return hermesProfilesOf(currentVaultAgentBinding());
}

/**
 * Whether a choice can be honoured HERE: right now, with this vault.
 *
 * A bare `hermes` means the vault's active agent, so it is available whenever
 * the vault has one. `hermes:<profile>` is available only when that profile is
 * in the vault's roster — switching to an agent the vault does not hold is not a
 * switch, it is an add, and that has its own door.
 */
function choiceAvailableHere(id: AgentChoiceId): boolean {
  const scope = currentVaultScope();
  if (scope === null) {
    // No vault: the setup screen chooses an ENGINE. A profile choice names an
    // agent that belongs to a vault, and there is none to point anywhere.
    return profileOfChoice(id) === null;
  }
  const profiles = vaultHermesProfiles();
  const profile = profileOfChoice(id);
  if (profile === null) return profiles.length > 0;
  return profiles.includes(profile);
}

/** The answer to "switch to Hermes" in a vault that has no Hermes agent. */
function noHermesAgentStatus(): HarnessStatus {
  return {
    kind: "needs_setup",
    message:
      "This vault has no Hermes agent. Add one in Settings › Agents in this vault, or keep using Pi.",
  };
}

/**
 * Make one of the vault's Hermes agents the one it answers with.
 *
 * Persisted on the vault's binding, which is the single place the choice lives —
 * `companion.ts` reads it when it needs a profile, so the running agent follows
 * without a second copy to keep in step. Null means "nothing to do".
 */
async function pointVaultAt(profile: string | null): Promise<string | null> {
  if (profile === null) return null;
  const switched = await setActiveHermesProfile(profile);
  return switched.ok ? null : switched.error;
}

/**
 * Switch companion, persist it, and bring the new one up — the BOOT path.
 *
 * The boot and the setup screen wait for the answer, because their job is to
 * report a failure in the agent's own words (no CLI, no key, a port that is
 * busy). A switch made from the studio must not wait: see `switchHarness`.
 */
export async function useHarness(id: AgentChoiceId): Promise<HarnessStatus> {
  const engine = engineOfChoice(id);
  if (engine === "hermes" && !choiceAvailableHere(id)) return noHermesAgentStatus();
  const refusal = await pointVaultAt(profileOfChoice(id));
  if (refusal) return { kind: "needs_setup", message: refusal };
  active = engine;
  hydrated = true;
  // An explicit choice is not a fallback: the note about the agent that was
  // replaced does not survive the operator asking for something else.
  setHarnessFallbackNote("pi", null);
  await rememberChoice(engine);
  publishHarnessChanged({
    harness: engine,
    vaultId: currentVaultScope()?.id ?? null,
  });
  const status = await byId[engine].ensure();
  return publishHarnessStatus(engine, status);
}

/**
 * Remember the choice without letting a prefs write decide whether the switch
 * holds: the agent is running for this session either way.
 */
async function rememberChoice(id: HarnessId): Promise<void> {
  try {
    await persistHarnessChoice(id);
  } catch {
    // The switch still holds for this run.
  }
}

/**
 * Publish a `switching` answer and let the target's own verdict land later.
 *
 * A switch does not wait for the target to boot: holding the studio still while
 * a gateway restarted looked exactly like a reconnection. The ensure publishes
 * its own verdict (tagged with its agent) and a throw is still a status the
 * operator can read.
 */
function bringUpInBackground(id: HarnessId, answer: HarnessStatus): HarnessStatus {
  publishHarnessStatus(id, answer);
  void byId[id]
    .ensure()
    .then((status) => publishHarnessStatus(id, status))
    .catch(() => publishHarnessStatus(id, { kind: "disconnected" }));
  return answer;
}

/**
 * Pi answers when an automatic choice cannot start.
 *
 * The boot resolution and a vault open are automatic choices: the operator
 * asked to use the app, not to wait on an external gateway. Moving the running
 * choice to Pi leaves the selected agent BOUND to the vault — `persistHarnessChoice`
 * rewrites only the `harness` field, never `hermesProfile` — so once
 * Hermes is fixed it is one click away in Settings › Agents in this vault, not
 * a re-add. The binding change is also what keeps the next launch from trying
 * the same dead gateway all over again.
 *
 * The failed agent's own sentence is already on the status bus (its ensure
 * published it while it was still the active agent), so this publishes the
 * switch and Pi's verdict in that order and nothing else.
 */
async function fallBackToPi(failed: HarnessStatus): Promise<HarnessStatus> {
  // The failed agent's own sentence is armed on the bus BEFORE Pi is asked to
  // come up, so it rides every Pi status from here on — including an automatic
  // ensure of Pi that a vault open fires a moment later and that would
  // otherwise publish a plain `ready` over it. This is the only place the
  // operator can read WHY the agent they chose is not the one answering, so the
  // fallback must never be silent.
  const message =
    failed.kind === "disconnected"
      ? "The Hermes agent did not answer."
      : byId.hermes.statusMessage(failed);
  setHarnessFallbackNote("pi", { harness: "hermes", message });
  active = "pi";
  await rememberChoice("pi");
  publishHarnessChanged({
    harness: "pi",
    vaultId: currentVaultScope()?.id ?? null,
  });
  const status = await byId.pi
    .ensure()
    .catch(() => ({ kind: "disconnected" }) as HarnessStatus);
  return publishHarnessStatus("pi", status);
}

/**
 * Bring an automatically chosen agent up in the background, falling back to Pi.
 *
 * A switch never waits for its target: holding the studio still while a gateway
 * restarted looked exactly like a reconnection. But when the target is Hermes
 * and it does not reach `ready`, the app must not sit on an agent that cannot
 * answer — Pi takes over as soon as that verdict lands.
 */
function bringUpAutomatically(id: HarnessId, answer: HarnessStatus): HarnessStatus {
  publishHarnessStatus(id, answer);
  void byId[id]
    .ensure()
    .then(async (status) => {
      if (id === "hermes") {
        if (status.kind !== "ready") {
          await fallBackToPi(status);
          return;
        }
        // Hermes answered on its own: the note about it is no longer true.
        setHarnessFallbackNote("pi", null);
      }
      publishHarnessStatus(id, status);
    })
    .catch(async () => {
      if (id === "hermes") {
        await fallBackToPi({ kind: "disconnected" });
        return;
      }
      publishHarnessStatus(id, { kind: "disconnected" });
    });
  return answer;
}

/**
 * The boot ensure, for the renderer's first read.
 *
 * `fallBackToPi` is set only by that boot read. A vault open has its own
 * automatic path (`bringUpAutomatically`), and a `Recheck` from Settings is the
 * operator diagnosing the agent they chose — it gets the agent's own answer and
 * never a silent switch.
 */
export async function ensureActiveHarness(options?: {
  fallBackToPi?: boolean;
}): Promise<HarnessStatus> {
  if (active === "hermes" && options?.fallBackToPi) {
    let status: HarnessStatus;
    try {
      status = await byId.hermes.ensure();
    } catch {
      status = { kind: "disconnected" };
    }
    if (status.kind === "ready") {
      setHarnessFallbackNote("pi", null);
      return status;
    }
    return fallBackToPi(status);
  }
  return activeHarness().ensure();
}

/**
 * Switch companion from the app that is already open.
 *
 * The choice flips at once, the answer is whatever the target last reported
 * (or a `switching` status when it has never answered), and the ensure runs in
 * the background. Owners that are already up keep running: an agent is a
 * service, not a page.
 */
export async function switchHarness(id: AgentChoiceId): Promise<HarnessStatus> {
  const engine = engineOfChoice(id);
  if (engine === "hermes" && !choiceAvailableHere(id)) return noHermesAgentStatus();
  const profile = profileOfChoice(id);
  const currentProfile = currentVaultAgentBinding()?.hermesProfile ?? null;
  // A different agent on the same engine is a different agent: it has never
  // answered, so the previous one's status is not its answer.
  const movingAgent = profile !== null && profile !== currentProfile;
  if (active === engine && !movingAgent) {
    return lastHarnessStatus(engine) ?? byId[engine].status();
  }
  const refusal = await pointVaultAt(profile);
  if (refusal) return { kind: "needs_setup", message: refusal };
  active = engine;
  hydrated = true;
  setHarnessFallbackNote("pi", null);
  await rememberChoice(engine);
  publishHarnessChanged({
    harness: engine,
    vaultId: currentVaultScope()?.id ?? null,
  });
  return bringUpInBackground(
    engine,
    (movingAgent ? null : lastHarnessStatus(engine)) ?? {
      kind: "switching",
      harness: engine,
    },
  );
}

/**
 * Make the open vault's bound agent the running one.
 *
 * Called on vault open, after its binding has been settled. Module state and the
 * change push only — the vault already remembers the choice, so nothing is
 * persisted here — and the answer is always `switching`: a status from the
 * previous vault's agent is not this one's answer, even when the harness id
 * happens to be the same.
 *
 * This is an AUTOMATIC choice, so a bound Hermes that cannot start falls back
 * to Pi (`bringUpAutomatically`) instead of opening the studio on an agent that
 * cannot answer. Opening a vault is the operator asking to use their data, not
 * asking for a gateway.
 */
export async function applyHarnessSelection(id: HarnessId): Promise<HarnessStatus> {
  active = id;
  hydrated = true;
  publishHarnessChanged({
    harness: id,
    vaultId: currentVaultScope()?.id ?? null,
  });
  return bringUpAutomatically(id, { kind: "switching", harness: id });
}

/**
 * The per-harness capability facts, kept beside the summaries so there is one
 * place to update when a harness gains a frame. These are claims about what the
 * adapter can emit today, not what the vendor could theoretically provide.
 */
const PI_CAPABILITIES: HarnessTurnCapabilities = {
  toolRows: true,
  toolArgs: true,
  toolCallIds: true,
  toolResultsLive: true,
  toolResultsOnSettle: true,
  toolDurations: true,
  toolProgress: true,
  reasoning: "delta",
  commentary: true,
  steps: true,
  usage: true,
  history: true,
  approvals: true,
  steering: true,
};

const HERMES_CAPABILITIES: HarnessTurnCapabilities = {
  toolRows: true,
  toolArgs: true,
  // The session chat stream carries no tool_call_id on tool.started/completed.
  toolCallIds: false,
  toolResultsLive: false,
  // The terminal run.<status> row carries the turn's transcript, results included.
  toolResultsOnSettle: true,
  toolDurations: false,
  toolProgress: false,
  // The session route's thinking is a sampled preview, not a delta stream.
  reasoning: "preview",
  // Forwarded only when the runtime emits assistant.commentary.
  commentary: true,
  steps: false,
  usage: true,
  history: true,
  approvals: true,
  steering: true,
};

/** The label a Hermes agent gets in the switcher: its profile, made readable. */
function profileTitle(profile: string): string {
  if (profile === "lifequest") return "LifeQuest";
  return profile
    .replace(/[-_]+/g, " ")
    .replace(/\b\w/g, (char) => char.toUpperCase())
    .trim();
}

/**
 * The rows the agent switcher offers.
 *
 * With a vault open, one row per Hermes agent it HOLDS plus Pi — an agent the
 * operator added is an agent they can switch to, and each row carries the face
 * Hermes Desktop gives that profile so the roster matches what they see there.
 * The vault's active agent is the active Hermes row.
 *
 * With no vault open the rows are the two ENGINES, exactly as they were: the
 * setup screen and the app-level harness pages choose an engine before any
 * profile exists to choose between.
 *
 * Async because a profile's avatar is read from disk (once per profile per
 * launch — see `hermesProfileAvatarDataUrl`).
 */
export async function harnessSummaries(): Promise<HarnessSummary[]> {
  const scope = currentVaultScope();
  if (scope === null) {
    return [
      {
        id: "hermes",
        name: "Hermes",
        blurb: "External sidekick",
        kind: "external",
        active: active === "hermes",
        icon: "hermes",
        capabilities: HERMES_CAPABILITIES,
      },
      {
        id: "pi",
        name: "Pi",
        blurb: "Built in",
        kind: "embedded",
        active: active === "pi",
        icon: "pi",
        capabilities: PI_CAPABILITIES,
      },
    ];
  }
  const bound = currentVaultAgentBinding();
  const activeProfile = bound?.hermesProfile ?? null;
  const rows: HarnessSummary[] = [];
  const remoteProfiles = vaultHermesProfiles().filter(
    (entry) => parseHermesProfileRef(entry)?.kind === "remote",
  );
  const remoteConnMap = new Map<string, { label: string; kind: "ssh" | "remote" }>();
  if (remoteProfiles.length > 0) {
    const { connections } = await loadHermesDesktopConnections(
      hermesRoot(process.env, os.homedir()),
    );
    for (const conn of connections) {
      remoteConnMap.set(conn.id, { label: conn.label, kind: conn.kind });
    }
  }
  for (const profile of vaultHermesProfiles()) {
    const parsed = parseHermesProfileRef(profile);
    if (parsed?.kind === "remote") {
      const conn = remoteConnMap.get(parsed.connectionId);
      const label = conn?.label ?? parsed.connectionId;
      const kind = conn?.kind ?? "ssh";
      const transportTag = kind === "ssh" ? "SSH" : "Remote";
      rows.push({
        id: `hermes:${profile}`,
        name: profileTitle(parsed.profile),
        blurb: `${label} · ${transportTag}`,
        kind: "external",
        active: active === "hermes" && activeProfile === profile,
        icon: "hermes",
        profile,
        remote: { connectionId: parsed.connectionId, label, kind },
        avatarDataUrl: null,
        capabilities: HERMES_CAPABILITIES,
      });
    } else {
      rows.push({
        id: `hermes:${profile}`,
        name: profileTitle(profile),
        blurb: `Hermes · ${profile}`,
        kind: "external",
        active: active === "hermes" && activeProfile === profile,
        icon: "hermes",
        profile,
        avatarDataUrl: await hermesProfileAvatarDataUrl(profile),
        capabilities: HERMES_CAPABILITIES,
      });
    }
  }
  rows.push({
    id: "pi",
    name: "Pi",
    blurb: "Built in",
    kind: "embedded",
    active: active === "pi",
    icon: "pi",
    capabilities: PI_CAPABILITIES,
  });
  return rows;
}

/** Both, on quit: a harness that is not active may still hold a child or a socket. */
export async function shutdownHarnesses(): Promise<void> {
  await Promise.allSettled([byId.hermes.shutdown(), byId.pi.shutdown()]);
}
