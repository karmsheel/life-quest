/**
 * E2E harness for the redesigned Agents page (`/personnel`), the dock's
 * multi-Hermes switcher, and Hermes Desktop profile avatars.
 *
 * Driven by `personnel-agents.electron.mjs` and
 * `tests/personnel-agents-e2e.test.ts`.
 *
 * A system-in-isolation rig, so the ways it can fail are written down first:
 *
 *  1. The In LifeQuest roster does not show both the vault's Hermes agent
 *     (`LifeQuest`, id `hermes:lifequest`) and the built-in `Pi`, or the
 *     Hermes agent loses its Hermes Desktop avatar (`data-hermes-avatar`).
 *  2. The Detected in Hermes Desktop grid does not list Coder and Researcher,
 *     or their Hermes Desktop avatars are missing.
 *  3. Scan Hermes agents does not reach `hermesDiscoverProfiles` or writes no
 *     status sentence.
 *  4. Add to LifeQuest does not move Coder out of Detected and into In
 *     LifeQuest (`agent-card-hermes:coder`), or the dock's AgentSwitcher never
 *     learns the new agent (`agent-picker-option-hermes:coder`).
 *  5. Assigning Coder to Career does not write `agentScopes` through
 *     `settingsUpdate` with `{ agentId: "hermes:coder", domains: ["career"] }`
 *     and the matching `defaultFor`.
 *  6. Pull from Hermes does not call `hermesProfileAvatar("coder")` or leaves
 *     the custom picture unapplied (`data-custom-avatar`), or Reset does not
 *     return the agent to its Hermes Desktop avatar.
 *  7. A card or the side-by-side dock widens the page horizontally, or the
 *     page logs a runtime error.
 *
 * The IPC bridge is stubbed (a dev-server page has no preload); PersonnelStudio,
 * AgentSwitcher, the providers, the real CSS and the layout engine are the
 * shipping code.
 */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { AgentSwitcher } from "@/components/hermes/AgentSwitcher";
import { PersonnelStudio } from "@/components/personnel/PersonnelStudio";
import { ThemeProvider } from "@/components/theme/ThemeProvider";
import { AgentsProvider } from "@/state/AgentsProvider";
import { CompanionProvider } from "@/state/CompanionProvider";
import { VaultProvider } from "@/state/VaultProvider";
import type {
  AgentChoiceId,
  CompanionStatus,
  HarnessSummary,
  VaultAgentBinding,
  VaultAgentProfile,
  VaultAgentsState,
} from "@/vite-env";
import type { AgentScope } from "@lifequest/vault-core/pure";
import type { VaultSettings, VaultSnapshot } from "@lifequest/vault-core";
import "@/styles/global.css";

const ok = <T,>(value: T) => Promise.resolve({ ok: true as const, value });

/**
 * Four real PNG data URLs (32px discs in distinct colours), standing in for
 * the pictures Hermes Desktop already keeps for each installed profile.
 */
const AVATAR_LIFEQUEST =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAAhElEQVR42u2XwQ3AIAwDGYJhO2J3YYiWAZCa1LFsJCLly92HxGltx+rX/axaAqXLZMGlIigckqiC/5KohqckWPCQBBv+KRF9YNZYNSSAwmGJCnhGIi0QhUclqPC0xBE4AnIB+TfcYhDRR7F8GVmsY3kgsYhkFqHUIpZbHCYWp5nNccqqF5h8NkbnAbmPAAAAAElFTkSuQmCC";
const AVATAR_CODER =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAAhElEQVR42u2XwQ3AIAwDGYeZOnF3YYiWAZCa1LFsJCLly92HxGltx7qv/qxaAqXLZMGlIigckqiC/5KohqckWPCQBBv+KRF9YNZYNSSAwmGJCnhGIi0QhUclqPC0xBE4AnIB+TfcYhDRR7F8GVmsY3kgsYhkFqHUIpZbHCYWp5nNccqqF7p9IX5Jgn/OAAAAAElFTkSuQmCC";
const AVATAR_DESIGNER =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAAhElEQVR42u2XwQ3AIAwDGYw5O0m3YoiWAZCa1LFsJCLly92HxGltx7r6/axaAqXLZMGlIigckqiC/5KohqckWPCQBBv+KRF9YNZYNSSAwmGJCnhGIi0QhUclqPC0xBE4AnIB+TfcYhDRR7F8GVmsY3kgsYhkFqHUIpZbHCYWp5nNccqqF/PRni5C58cGAAAAAElFTkSuQmCC";
const AVATAR_RESEARCHER =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAAhElEQVR42u2XwQ3AIAwDGYeZOliXZIiWAZCa1LFsJCLly92HxGltx+r39axaAqXLZMGlIigckqiC/5KohqckWPCQBBv+KRF9YNZYNSSAwmGJCnhGIi0QhUclqPC0xBE4AnIB+TfcYhDRR7F8GVmsY3kgsYhkFqHUIpZbHCYWp5nNccqqF+JpuYet9X2lAAAAAElFTkSuQmCC";

const AVATARS: Record<string, string> = {
  lifequest: AVATAR_LIFEQUEST,
  coder: AVATAR_CODER,
  designer: AVATAR_DESIGNER,
  researcher: AVATAR_RESEARCHER,
};

const NOW = "2026-11-01T08:00:00.000Z";

const PROFILES: VaultAgentProfile[] = [
  {
    name: "lifequest",
    path: "/root/.hermes/profiles/lifequest",
    isDefault: false,
    hasSoul: true,
    hasConfig: true,
    usedBy: [],
    hasAvatar: true,
    avatarDataUrl: AVATAR_LIFEQUEST,
  },
  {
    name: "coder",
    path: "/root/.hermes/profiles/coder",
    isDefault: false,
    hasSoul: true,
    hasConfig: true,
    usedBy: [],
    hasAvatar: true,
    avatarDataUrl: AVATAR_CODER,
  },
  {
    name: "designer",
    path: "/root/.hermes/profiles/designer",
    isDefault: false,
    hasSoul: true,
    hasConfig: true,
    usedBy: [],
    hasAvatar: true,
    avatarDataUrl: AVATAR_DESIGNER,
  },
  {
    name: "researcher",
    path: "/root/.hermes/profiles/researcher",
    isDefault: false,
    hasSoul: true,
    hasConfig: true,
    usedBy: [],
    hasAvatar: true,
    avatarDataUrl: AVATAR_RESEARCHER,
  },
];

const VAULT_ID = "harness-vault";

let settings: VaultSettings & { agentScopes?: AgentScope[] } = {
  hermesBaseUrl: "http://127.0.0.1:1",
  theme: "dark",
  weekStartDay: "monday",
  autoApproveInserts: [],
  chatQuestions: [],
  decisionInbox: { autoOpen: false, autoClose: true },
  reviewAvailability: {
    daily: { daysBeforeEnd: 0, timeOfDay: "20:00" },
    weekly: { daysBeforeEnd: 2, timeOfDay: "18:00" },
    monthly: { daysBeforeEnd: 3, timeOfDay: "18:00" },
    quarterly: { daysBeforeEnd: 7, timeOfDay: "18:00" },
    yearly: { daysBeforeEnd: 14, timeOfDay: "18:00" },
  },
  agentScopes: [],
};

const SNAPSHOT: VaultSnapshot = {
  rootPath: "C:\\personnel-agents-harness-vault",
  lifequest: {
    schemaVersion: 1,
    id: VAULT_ID,
    name: "Harness Vault",
    createdAt: NOW,
  },
  settings: settings as VaultSettings,
  domains: [
    {
      slug: "life",
      meta: {
        name: "Life",
        description: null,
        color: null,
        sortOrder: 0,
        archivedAt: null,
        unlockedAt: NOW,
        createdAt: NOW,
        updatedAt: NOW,
      },
      documents: {
        premise: { kind: "premise", title: "Life premise", locked: false, updatedAt: NOW, bodyMarkdown: "Life." },
        principles: { kind: "principles", title: "Life principles", locked: false, updatedAt: NOW, bodyMarkdown: "Life." },
        what: { kind: "what", title: "Life what", locked: false, updatedAt: NOW, bodyMarkdown: "Life." },
        why: { kind: "why", title: "Life why", locked: false, updatedAt: NOW, bodyMarkdown: "Life." },
        how: { kind: "how", title: "Life how", locked: false, updatedAt: NOW, bodyMarkdown: "Life." },
      },
    },
    {
      slug: "career",
      meta: {
        name: "Career",
        description: null,
        color: null,
        sortOrder: 1,
        archivedAt: null,
        unlockedAt: NOW,
        createdAt: NOW,
        updatedAt: NOW,
      },
      documents: {
        premise: { kind: "premise", title: "Career premise", locked: false, updatedAt: NOW, bodyMarkdown: "Career." },
        principles: { kind: "principles", title: "Career principles", locked: false, updatedAt: NOW, bodyMarkdown: "Career." },
        what: { kind: "what", title: "Career what", locked: false, updatedAt: NOW, bodyMarkdown: "Career." },
        why: { kind: "why", title: "Career why", locked: false, updatedAt: NOW, bodyMarkdown: "Career." },
        how: { kind: "how", title: "Career how", locked: false, updatedAt: NOW, bodyMarkdown: "Career." },
      },
    },
    {
      slug: "health",
      meta: {
        name: "Health",
        description: null,
        color: null,
        sortOrder: 2,
        archivedAt: null,
        unlockedAt: NOW,
        createdAt: NOW,
        updatedAt: NOW,
      },
      documents: {
        premise: { kind: "premise", title: "Health premise", locked: false, updatedAt: NOW, bodyMarkdown: "Health." },
        principles: { kind: "principles", title: "Health principles", locked: false, updatedAt: NOW, bodyMarkdown: "Health." },
        what: { kind: "what", title: "Health what", locked: false, updatedAt: NOW, bodyMarkdown: "Health." },
        why: { kind: "why", title: "Health why", locked: false, updatedAt: NOW, bodyMarkdown: "Health." },
        how: { kind: "how", title: "Health how", locked: false, updatedAt: NOW, bodyMarkdown: "Health." },
      },
    },
  ],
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

let binding: VaultAgentBinding = {
  harness: "hermes",
  hermesProfile: "lifequest",
  hermesProfiles: ["lifequest"],
};

let activeAgent: AgentChoiceId = "hermes:lifequest";

const calls = {
  discover: 0,
  addHermes: [] as unknown[],
  removeHermes: [] as string[],
  settingsUpdate: [] as unknown[],
  hermesProfileAvatar: [] as string[],
  switchHarness: [] as string[],
  useHarness: [] as string[],
};

const harnessListeners: ((payload: { harness: "hermes" | "pi"; vaultId: string | null }) => void)[] = [];
function publishHarness(harness: "hermes" | "pi") {
  for (const listener of [...harnessListeners]) {
    try {
      listener({ harness, vaultId: VAULT_ID });
    } catch {
      // One broken listener must not keep the others from hearing it.
    }
  }
}

function humanize(profile: string): string {
  const words = profile
    .replace(/[-_.]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return profile;
  return words
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

function harnessList(): HarnessSummary[] {
  const profiles = binding.hermesProfiles ?? (binding.hermesProfile ? [binding.hermesProfile] : []);
  const hermesRows: HarnessSummary[] = profiles.map((profile) => ({
    id: `hermes:${profile}` as AgentChoiceId,
    name: profile === "lifequest" ? "LifeQuest" : humanize(profile),
    blurb: `Hermes Desktop profile ${profile}`,
    kind: "external" as const,
    active: activeAgent === `hermes:${profile}`,
    icon: "hermes",
    profile,
    avatarDataUrl: AVATARS[profile] ?? null,
    capabilities: {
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
    },
  }));
  const piRow: HarnessSummary = {
    id: "pi",
    name: "Pi",
    blurb: "The built-in companion",
    kind: "embedded",
    active: activeAgent === "pi",
    icon: "pi",
    capabilities: {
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
    },
  };
  return [...hermesRows, piRow];
}

const READY: CompanionStatus = {
  kind: "ready",
  harness: "hermes",
  detail: "Ready · rig · rig-model",
};

const bridge: Record<string, unknown> = {
  vaultGetSnapshot: () => ok(SNAPSHOT),
  vaultListRecent: () => Promise.resolve([]),
  domainGetActive: () => ok(null),
  domainSetActive: () => ok(null),
  onVaultFileChanged: () => () => {},
  onVaultDataChanged: () => () => {},
  settingsUpdate: (patch: Partial<VaultSettings>) => {
    calls.settingsUpdate.push(JSON.parse(JSON.stringify(patch)));
    settings = { ...settings, ...patch };
    SNAPSHOT.settings = settings as VaultSettings;
    return ok(settings as VaultSettings);
  },

  themesList: () => ok([]),
  themeGetState: () => ok({ keptFile: null }),
  onThemesChanged: () => () => {},

  companionEnsure: () => Promise.resolve(READY),
  companionStatus: () => Promise.resolve({ ...READY, harness: activeAgent === "pi" ? "pi" : "hermes" }),
  companionHarnesses: () => Promise.resolve(harnessList()),
  companionSwitchHarness: (id: AgentChoiceId) => {
    calls.switchHarness.push(id);
    activeAgent = id;
    const engine = id === "pi" ? "pi" : "hermes";
    publishHarness(engine);
    return Promise.resolve({ kind: "switching", harness: engine } satisfies CompanionStatus);
  },
  companionUseHarness: (id: AgentChoiceId) => {
    calls.useHarness.push(id);
    activeAgent = id;
    const engine = id === "pi" ? "pi" : "hermes";
    publishHarness(engine);
    return Promise.resolve({
      kind: "ready",
      harness: engine,
      detail: "Ready · rig · rig-model",
    } satisfies CompanionStatus);
  },
  onCompanionStatusChanged: () => () => {},
  onCompanionHarnessChanged: (cb: (payload: { harness: "hermes" | "pi"; vaultId: string | null }) => void) => {
    harnessListeners.push(cb);
    return () => {
      const at = harnessListeners.indexOf(cb);
      if (at >= 0) harnessListeners.splice(at, 1);
    };
  },

  vaultAgentsGet: (): Promise<VaultAgentsState> =>
    Promise.resolve({
      vaultId: VAULT_ID,
      binding,
      installedProfiles: PROFILES,
      vaultOpen: true,
    }),
  vaultAgentsAddHermes: (input: { mode: "fresh"; name?: string } | { mode: "existing"; profile: string }) => {
    calls.addHermes.push(JSON.parse(JSON.stringify(input)));
    const profile = input.mode === "existing" ? input.profile : (input.name ?? "fresh-agent");
    const current = binding.hermesProfiles ?? [];
    if (!current.includes(profile)) {
      binding = { ...binding, hermesProfiles: [...current, profile] };
    }
    return Promise.resolve({ ok: true as const, value: binding });
  },
  vaultAgentsRemoveHermes: (profile?: string) => {
    calls.removeHermes.push(profile ?? "*");
    const current = binding.hermesProfiles ?? [];
    const next = profile ? current.filter((entry) => entry !== profile) : [];
    binding = { ...binding, hermesProfiles: next };
    return Promise.resolve({ ok: true as const, value: binding });
  },
  hermesDiscoverProfiles: () => {
    calls.discover += 1;
    return ok(PROFILES);
  },
  hermesProfileAvatar: (profile: string) => {
    calls.hermesProfileAvatar.push(profile);
    return ok(AVATARS[profile] ?? null);
  },
  connectedAgentsList: () => ok([]),
  connectedAgentsListInvites: () => ok([]),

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
    const name = String(prop);
    if (/^on[A-Z]/.test(name)) return () => () => {};
    if (/(List|Recent|Options|Invites|Sessions|Tools)$/.test(name)) return () => ok([]);
    return () => ok(null);
  },
  has: () => true,
});

(window as unknown as { lifequest: unknown }).lifequest = stubbed;
(window as unknown as { personnelAgentsCalls: typeof calls }).personnelAgentsCalls = calls;

const root = document.getElementById("root");
if (!root) throw new Error("#root missing from personnel-agents.html");

createRoot(root).render(
  <StrictMode>
    <ThemeProvider>
      <CompanionProvider>
        <VaultProvider>
          <AgentsProvider>
            <MemoryRouter initialEntries={["/personnel"]}>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "minmax(0, 1fr) 320px",
                  alignItems: "start",
                  gap: 24,
                  padding: 24,
                  boxSizing: "border-box",
                  minHeight: "100%",
                }}
              >
                <main data-testid="personnel-host">
                  <PersonnelStudio />
                </main>
                <aside
                  data-testid="dock-host"
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    gap: 12,
                    padding: 16,
                    minWidth: 0,
                    border: "1px solid var(--border)",
                    borderRadius: "var(--radius-sm)",
                    background: "var(--card)",
                  }}
                >
                  <span
                    style={{
                      fontSize: "0.7rem",
                      fontWeight: 600,
                      letterSpacing: "0.04em",
                      textTransform: "uppercase",
                      color: "var(--muted-foreground)",
                    }}
                  >
                    Dock agent switcher
                  </span>
                  <AgentSwitcher />
                </aside>
              </div>
            </MemoryRouter>
          </AgentsProvider>
        </VaultProvider>
      </CompanionProvider>
    </ThemeProvider>
  </StrictMode>,
);

let settle: () => void = () => {};
const ready = new Promise<void>((resolve) => {
  settle = resolve;
});

const waitForPage = () => {
  const cards = document.querySelectorAll(".agents-grid .agent-card");
  const lifequest = document.querySelector('[data-testid="agent-card-hermes:lifequest"]');
  const lifequestAvatar = document.querySelector(
    '[data-testid="agent-card-hermes:lifequest"] [data-hermes-avatar="true"]',
  );
  const pi = document.querySelector('[data-testid="agent-card-pi"]');
  const coder = document.querySelector('[data-testid="detected-agent-coder"]');
  const researcher = document.querySelector('[data-testid="detected-agent-researcher"]');
  const staleLifequest = document.querySelector('[data-testid="detected-agent-lifequest"]');
  const trigger = document.querySelector('[data-testid="agent-picker-trigger"]');
  if (
    cards.length < 2 ||
    !lifequest ||
    !lifequestAvatar ||
    !pi ||
    !coder ||
    !researcher ||
    staleLifequest ||
    !trigger
  ) {
    requestAnimationFrame(waitForPage);
    return;
  }
  requestAnimationFrame(() => requestAnimationFrame(() => settle()));
};
requestAnimationFrame(waitForPage);

(window as unknown as { personnelAgentsHarnessReady: Promise<void> }).personnelAgentsHarnessReady =
  ready;
