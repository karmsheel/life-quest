/**
 * E2E harness for Settings → Hermes (driven by `settings-hermes.electron.mjs`).
 *
 * A system-in-isolation rig, so the ways it can fail are written down first:
 *
 *  1. The MCP doors are not at the top of the page: the operator comes here to
 *     copy a door's address, and it is still below the agent card.
 *  2. A fact's name and its value are stacked again — `Profile` on one line, the
 *     path on the next — so five facts read as ten rows.
 *  3. The "Agents in this vault" card does not render the open vault's binding:
 *     Pi must always be offered, and a bound Hermes agent must name its profile,
 *     read "Bound to this vault", and warn when another vault already shares it.
 *  4. Removing the agent does not reach `vaultAgentsRemoveHermes`, or the page
 *     does not fall back to Pi after it.
 *  5. The filing preference is a raw checkbox again instead of the switch.
 *  6. The switch does not persist: the click never reaches `companionSetFiling`,
 *     or it sends the old value.
 *  7. A door that failed to bind loses its own error while the page is
 *     rearranged.
 *  8. Long profile paths widen the page instead of truncating inside a card.
 *
 * The IPC bridge is stubbed (there is no Electron preload on a dev-server page);
 * the settings page, the real CSS and the real layout engine are shipping code.
 */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { SettingsOverlay } from "@/components/settings/SettingsOverlay";
import { ThemeProvider } from "@/components/theme/ThemeProvider";
import { CompanionProvider } from "@/state/CompanionProvider";
import { VaultProvider } from "@/state/VaultProvider";
import "@/styles/global.css";

const ok = <T,>(value: T) => Promise.resolve({ ok: true as const, value });

const SNAPSHOT = {
  rootPath: "/harness-vault",
  lifequest: {
    schemaVersion: 1 as const,
    id: "harness-vault",
    name: "Harness Vault",
    createdAt: "2026-01-01T00:00:00.000Z",
  },
  settings: {
    hermesBaseUrl: "http://127.0.0.1:1",
    theme: "dark" as const,
    weekStartDay: "monday" as const,
  },
  domains: [],
  agents: [],
  decisions: [],
  log: [],
  map: null,
  mapError: null,
  goals: [],
  goalsError: null,
  reviews: [],
  planning: [],
  weeklyFileCount: 0,
};

/** Three installed profiles, none of them the one the companion is on. */
const PROFILES = [
  {
    name: "default",
    path: "/root/.hermes",
    isDefault: true,
    hasConfig: true,
    hasSoul: false,
    hasEnv: true,
  },
  {
    name: "brook",
    path: "/root/.hermes/profiles/brook",
    isDefault: false,
    hasConfig: true,
    hasSoul: true,
    hasEnv: true,
  },
  {
    name: "coder",
    path: "/root/.hermes/profiles/coder",
    isDefault: false,
    hasConfig: true,
    hasSoul: true,
    hasEnv: true,
  },
];

/** The app runs on `lifequest`, which is not installed yet: the create card is
 * the one that reads "In use". That is the branch the old picker got wrong. */
let activeProfile = "lifequest";

/**
 * The open vault's agent binding and the installed profiles the card can list.
 * Hermes is bound to `brook`, and `brook` is already in use on another vault —
 * so the card must carry the shared-memory warning before the rig is satisfied.
 */
let binding: { harness: "hermes" | "pi"; hermesProfile: string | null } = {
  harness: "hermes",
  hermesProfile: "brook",
};

const VAULT_PROFILES = [
  {
    name: "default",
    path: "/root/.hermes",
    isDefault: true,
    hasConfig: true,
    hasSoul: false,
    usedBy: [] as { vaultId: string; vaultName: string }[],
  },
  {
    name: "brook",
    path: "/root/.hermes/profiles/brook",
    isDefault: false,
    hasConfig: true,
    hasSoul: true,
    usedBy: [{ vaultId: "harness-other-vault", vaultName: "Other Vault" }],
  },
  {
    name: "coder",
    path: "/root/.hermes/profiles/coder",
    isDefault: false,
    hasConfig: true,
    hasSoul: true,
    usedBy: [] as { vaultId: string; vaultName: string }[],
  },
];

/** Both agents, as the dock's switcher and Settings' card read them. */
const HARNESSES = [
  {
    id: "hermes" as const,
    name: "Hermes",
    blurb: "The external sidekick",
    kind: "external" as const,
    active: true,
    icon: "hermes",
    capabilities: {},
  },
  {
    id: "pi" as const,
    name: "Pi",
    blurb: "The built-in companion",
    kind: "embedded" as const,
    active: false,
    icon: "pi",
    capabilities: {},
  },
];

const READY = {
  kind: "ready" as const,
  port: 8642,
  baseUrl: "http://127.0.0.1:8642/p/lifequest",
  startedByLifeQuest: false,
  profilePath: "/root/.hermes/profiles/lifequest",
  cliPath: "/usr/local/bin/hermes",
  childPid: null,
};

type Doors = {
  localUrl: string;
  inviteUrl: string;
  localError: string | null;
  inviteError: string | null;
};

const OPEN_DOORS: Doors = {
  localUrl: "http://127.0.0.1:8643/mcp",
  inviteUrl: "http://127.0.0.1:8646/mcp",
  localError: null,
  inviteError: null,
};

/**
 * The doors are read once per mount, so the "a door could not bind" state is a
 * second load with the flag in the URL — the same shape the operator sees when
 * the port was taken before the page opened.
 */
const DOORS_FAILED: Doors = {
  ...OPEN_DOORS,
  inviteError: "Port 8646 is already in use.",
};

const nextDoors = new URLSearchParams(window.location.search).has("doorsError")
  ? DOORS_FAILED
  : OPEN_DOORS;

/** The next state of the world; the driver swaps these then reloads. */
let doors = nextDoors;
let filing = true;

const calls = {
  ensure: 0,
  useProfile: [] as string[],
  filing: [] as boolean[],
  openFolder: 0,
  addHermes: [] as unknown[],
  removeHermes: 0,
  switchHarness: [] as string[],
};

/**
 * The push the real main process sends after it applies a vault's binding. The
 * page's providers subscribe to it, so the stub has to speak it too: otherwise
 * "Remove from this vault" would change the binding while the page kept showing
 * Hermes as the active agent, and the rig would be measuring a stub artefact.
 */
const harnessListeners: ((payload: { harness: "hermes" | "pi"; vaultId: string | null }) => void)[] = [];
function publishHarness(harness: "hermes" | "pi") {
  for (const listener of [...harnessListeners]) {
    try {
      listener({ harness, vaultId: SNAPSHOT.lifequest.id });
    } catch {
      // One broken listener must not keep the others from hearing it.
    }
  }
}

const bridge: Record<string, unknown> = {
  vaultGetSnapshot: () => ok(SNAPSHOT),
  vaultListRecent: () => Promise.resolve([]),
  onVaultFileChanged: () => () => {},
  // The theme provider reads the profile's theme list on mount and subscribes to
  // its changes: the generic fallback answers `ok(null)`, which crashes the
  // iteration and blanks the page before the feature under test paints.
  themesList: () => ok([]),
  themeGetState: () => ok({ keptFile: null }),
  onThemesChanged: () => () => {},
  companionEnsure: () => {
    calls.ensure += 1;
    return Promise.resolve(READY);
  },
  companionStatus: () => Promise.resolve(READY),
  companionProfilesList: () =>
    Promise.resolve({ active: activeProfile, profiles: PROFILES }),
  companionUseProfile: (name: string) => {
    calls.useProfile.push(name);
    activeProfile = name;
    return Promise.resolve(READY);
  },
  companionHarnesses: () =>
    Promise.resolve(
      HARNESSES.map((entry) => ({ ...entry, active: entry.id === binding.harness })),
    ),
  companionSwitchHarness: (id: string) => {
    calls.switchHarness.push(id);
    const next = id === "hermes" ? "hermes" : "pi";
    binding = { ...binding, harness: next };
    publishHarness(next);
    return Promise.resolve({ kind: "switching", harness: id });
  },
  onCompanionHarnessChanged: (cb: (payload: { harness: "hermes" | "pi"; vaultId: string | null }) => void) => {
    harnessListeners.push(cb);
    return () => {
      const at = harnessListeners.indexOf(cb);
      if (at >= 0) harnessListeners.splice(at, 1);
    };
  },
  vaultAgentsGet: () =>
    Promise.resolve({
      vaultId: SNAPSHOT.lifequest.id,
      binding,
      installedProfiles: VAULT_PROFILES,
      vaultOpen: true,
    }),
  vaultAgentsAddHermes: (input: { mode: "fresh"; name?: string } | { mode: "existing"; profile: string }) => {
    calls.addHermes.push(input);
    const hermesProfile =
      input.mode === "existing" ? input.profile : input.name ?? "harness-fresh";
    binding = { ...binding, hermesProfile };
    return Promise.resolve({ ok: true as const, value: binding });
  },
  vaultAgentsRemoveHermes: () => {
    calls.removeHermes += 1;
    binding = { harness: "pi", hermesProfile: null };
    // The real main process applies the new binding and publishes it; the page
    // follows the push (see `harnessListeners`).
    publishHarness("pi");
    return Promise.resolve({ ok: true as const, value: binding });
  },
  // After "Remove from this vault" the page is on Pi, and Settings renders the
  // built-in endpoint form. Its stub must answer with a PiSettings shape: the
  // generic `ok(null)` fallback would set the form's fields to undefined and
  // crash its `baseUrl.trim()` on the next paint.
  companionPiSettings: () =>
    Promise.resolve({
      baseUrl: "http://127.0.0.1:11434/v1",
      model: "rig-model",
      providerName: "Rig endpoint",
      hasKey: false,
      keyPersisted: false,
    }),
  companionPiSettingsSave: () => Promise.resolve(READY),
  companionGetFiling: () => Promise.resolve(filing),
  companionSetFiling: (enabled: boolean) => {
    calls.filing.push(enabled);
    filing = enabled;
    return Promise.resolve();
  },
  companionOpenProfileFolder: () => {
    calls.openFolder += 1;
    return Promise.resolve();
  },
  mcpGetDoors: () => Promise.resolve(doors),
  onCompanionStatusChanged: () => () => {},
  windowChrome: {
    get: () => Promise.resolve({ overlay: true, platform: "win32" }),
    setTitleBarOverlay: () => Promise.resolve(),
    minimize: () => {},
    toggleMaximize: () => {},
    close: () => {},
    isMaximized: () => Promise.resolve(false),
    onMaximizeChange: () => () => {},
  },
};

const stubbed = new Proxy(bridge, {
  get(target, prop) {
    const found = target[prop as string];
    if (found !== undefined) return found;
    return () => ok(null);
  },
  has: () => true,
});

(window as unknown as { lifequest: unknown }).lifequest = stubbed;
(window as unknown as { settingsHermesCalls: typeof calls }).settingsHermesCalls = calls;

const root = document.getElementById("root");
if (!root) throw new Error("#root missing from settings-hermes.html");

createRoot(root).render(
  <StrictMode>
    <ThemeProvider>
      <VaultProvider>
        <CompanionProvider>
          {/* The real sheet, over the real frame: the artifact has to be the
              surface the operator opens, not a panel on a harness width. */}
          <div className="app-root">
            <div className="app-root__body">
              <div className="shell" />
            </div>
          </div>
          <SettingsOverlay
            activeView="hermes"
            onViewChange={() => {}}
            onClose={() => {}}
          />
        </CompanionProvider>
      </VaultProvider>
    </ThemeProvider>
  </StrictMode>,
);

const knobs = {
  /** Replace the doors the page will read on its next load. */
  setDoors: (next: Doors) => {
    doors = next;
  },
  /** Replace the open vault's agent binding before the next load. */
  setBinding: (next: { harness: "hermes" | "pi"; hermesProfile: string | null }) => {
    binding = next;
  },
  /** Replace the profile the companion is on, before the next load. */
  setActiveProfile: (name: string) => {
    activeProfile = name;
  },
};
(window as unknown as { settingsHermesKnobs: typeof knobs }).settingsHermesKnobs = knobs;

let settle: () => void = () => {};
const ready = new Promise<void>((resolve) => {
  settle = resolve;
});

// The page is settled when its blocks, the switch and the shipped "Agents in
// this vault" card are all up: a partial paint is what the driver would
// otherwise measure.
const waitForPage = () => {
  const blocks = document.querySelectorAll(".settings-hermes__block");
  const toggle = document.querySelector('[role="switch"]');
  const vaultAgents = document.querySelector('[data-testid="vault-agents"]');
  const piCard = document.querySelector('[data-testid="vault-agent-pi"]');
  const hermesProfile = document.querySelector('[data-testid="vault-agent-hermes-profile"]');
  const facts = document.querySelectorAll(".settings-fact");
  if (
    blocks.length < 4 ||
    !toggle ||
    !vaultAgents ||
    !piCard ||
    !hermesProfile ||
    facts.length < 5
  ) {
    requestAnimationFrame(waitForPage);
    return;
  }
  requestAnimationFrame(() => requestAnimationFrame(() => settle()));
};
requestAnimationFrame(waitForPage);

(window as unknown as { settingsHermesHarnessReady: Promise<void> }).settingsHermesHarnessReady =
  ready;
