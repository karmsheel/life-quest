/**
 * E2E harness for remote Hermes Desktop agents (SSH + direct remote URL) on the
 * Agents page (`/personnel`) and in the dock's AgentSwitcher.
 *
 * Driven by `remote-hermes-agents.electron.mjs` and
 * `tests/remote-hermes-agents-e2e.test.ts`.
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
import type { ConnectedAgent, VaultSettings, VaultSnapshot } from "@lifequest/vault-core";
import "@/styles/global.css";

const ok = <T,>(value: T) => Promise.resolve({ ok: true as const, value });
const NOW = "2026-12-25T10:00:00.000Z";
const VAULT_ID = "remote-harness-vault";

const PROFILES: VaultAgentProfile[] = [
  {
    name: "lifequest",
    profileName: "lifequest",
    path: "/root/.hermes/profiles/lifequest",
    isDefault: false,
    hasSoul: true,
    hasConfig: true,
    usedBy: [],
    hasAvatar: false,
    avatarDataUrl: null,
    source: { kind: "local", connectionId: "local", label: "This device" },
  },
  {
    name: "remote:homelab:coder",
    profileName: "coder",
    displayName: "Homelab Coder",
    path: "ssh://homelab.ts.net/coder",
    isDefault: false,
    hasSoul: true,
    hasConfig: true,
    usedBy: [],
    hasAvatar: false,
    avatarDataUrl: null,
    source: {
      kind: "ssh",
      connectionId: "homelab",
      label: "Homelab",
      host: "homelab.ts.net",
    },
  },
  {
    name: "remote:vps-url:planner",
    profileName: "planner",
    displayName: "VPS Planner",
    path: "https://vps.example.ts.net",
    isDefault: false,
    hasSoul: true,
    hasConfig: true,
    usedBy: [],
    hasAvatar: false,
    avatarDataUrl: null,
    source: {
      kind: "remote",
      connectionId: "vps-url",
      label: "VPS",
      url: "https://vps.example.ts.net",
    },
  },
];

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
  rootPath: "/tmp/remote-harness-vault",
  lifequest: {
    schemaVersion: 1,
    id: VAULT_ID,
    name: "Remote Harness Vault",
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
let mcpAgents: ConnectedAgent[] = [];

const calls = {
  addHermes: [] as unknown[],
  removeHermes: [] as string[],
};

const harnessListeners: ((payload: { harness: "hermes" | "pi"; vaultId: string | null }) => void)[] = [];

function harnessList(): HarnessSummary[] {
  const profiles = binding.hermesProfiles ?? (binding.hermesProfile ? [binding.hermesProfile] : []);
  const hermesRows: HarnessSummary[] = profiles.map((profile) => {
    const found = PROFILES.find((entry) => entry.name === profile);
    const isRemote = found?.source && found.source.kind !== "local";
    return {
      id: `hermes:${profile}` as AgentChoiceId,
      name:
        profile === "lifequest"
          ? "LifeQuest"
          : (found?.displayName ?? found?.profileName ?? profile),
      blurb: isRemote
        ? `${found.source!.label} · ${found.source!.kind === "ssh" ? "SSH" : "Remote"}`
        : `Hermes · ${profile}`,
      kind: "external" as const,
      active: activeAgent === `hermes:${profile}`,
      icon: "hermes",
      profile,
      ...(isRemote
        ? {
            remote: {
              connectionId: found.source!.connectionId,
              label: found.source!.label,
              kind: found.source!.kind as "ssh" | "remote",
            },
          }
        : {}),
      avatarDataUrl: null,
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
  });
  return [
    ...hermesRows,
    {
      id: "pi",
      name: "Pi",
      blurb: "Built in",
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
    },
  ];
}

const READY: CompanionStatus = {
  kind: "ready",
  harness: "hermes",
  detail: "Ready · Homelab (SSH) · MCP tunnelled",
};

const bridge: Record<string, unknown> = {
  vaultGetSnapshot: () => ok(SNAPSHOT),
  vaultListRecent: () => Promise.resolve([]),
  domainGetActive: () => ok("career"),
  domainSetActive: () => ok(null),
  onVaultFileChanged: () => () => {},
  onVaultDataChanged: () => () => {},
  settingsUpdate: (patch: Partial<VaultSettings>) => {
    settings = { ...settings, ...patch };
    SNAPSHOT.settings = settings as VaultSettings;
    return ok(settings as VaultSettings);
  },
  themesList: () => ok([]),
  themeGetState: () => ok({ keptFile: null }),
  onThemesChanged: () => () => {},
  companionEnsure: () => Promise.resolve(READY),
  companionStatus: () => Promise.resolve(READY),
  companionHarnesses: () => Promise.resolve(harnessList()),
  companionSwitchHarness: (id: AgentChoiceId) => {
    activeAgent = id;
    const engine = id === "pi" ? "pi" : "hermes";
    for (const cb of [...harnessListeners]) cb({ harness: engine, vaultId: VAULT_ID });
    return Promise.resolve({ kind: "switching", harness: engine } satisfies CompanionStatus);
  },
  companionUseHarness: (id: AgentChoiceId) => {
    activeAgent = id;
    return Promise.resolve(READY);
  },
  onCompanionStatusChanged: () => () => {},
  onCompanionHarnessChanged: (cb: (payload: { harness: "hermes" | "pi"; vaultId: string | null }) => void) => {
    harnessListeners.push(cb);
    return () => {
      const idx = harnessListeners.indexOf(cb);
      if (idx >= 0) harnessListeners.splice(idx, 1);
    };
  },
  vaultAgentsGet: (): Promise<VaultAgentsState> =>
    Promise.resolve({
      vaultId: VAULT_ID,
      binding,
      installedProfiles: PROFILES,
      vaultOpen: true,
      remoteConnectionErrors: [
        {
          connectionId: "offline-box",
          label: "Offline Lab",
          error: "SSH command to Offline Lab timed out after 15s.",
        },
      ],
    }),
  vaultAgentsAddHermes: (input: {
    mode: "fresh" | "existing";
    profile?: string;
    domains?: string[];
  }) => {
    calls.addHermes.push(JSON.parse(JSON.stringify(input)));
    const profile = input.profile ?? "fresh-agent";
    const current = binding.hermesProfiles ?? [];
    if (!current.includes(profile)) {
      binding = { ...binding, hermesProfiles: [...current, profile] };
    }
    const found = PROFILES.find((entry) => entry.name === profile);
    if (found?.source?.kind === "ssh") {
      mcpAgents = [
        ...mcpAgents,
        {
          id: "mcp-remote-homelab-coder",
          name: `${found.profileName} (${found.source.label})`,
          fingerprint: "a1b2c3d4e5f6",
          status: "active",
          access: "read",
          domainSlugs: input.domains && input.domains.length > 0 ? input.domains : ["career", "health"],
          schedule: false,
          door: "invite",
          createdAt: NOW,
          decidedAt: NOW,
        },
      ];
    }
    return Promise.resolve({ ok: true as const, value: binding });
  },
  vaultAgentsRemoveHermes: (profile?: string) => {
    calls.removeHermes.push(profile ?? "*");
    const current = binding.hermesProfiles ?? [];
    binding = {
      ...binding,
      hermesProfiles: profile ? current.filter((p) => p !== profile) : [],
    };
    if (profile === "remote:homelab:coder") {
      mcpAgents = [];
    }
    return Promise.resolve({ ok: true as const, value: binding });
  },
  hermesDiscoverProfiles: () => ok(PROFILES),
  hermesProfileAvatar: () => ok(null),
  connectedAgentsList: () => ok(mcpAgents),
  connectedAgentsListInvites: () => ok([]),
  windowChrome: {
    get: () => Promise.resolve({ overlay: true, platform: "linux" }),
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
(window as unknown as { remoteAgentsCalls: typeof calls }).remoteAgentsCalls = calls;

const root = document.getElementById("root");
if (!root) throw new Error("#root missing from remote-hermes-agents.html");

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
  const sshDetected = document.querySelector(
    '[data-testid="detected-agent-remote:homelab:coder"]',
  );
  const urlDetected = document.querySelector(
    '[data-testid="detected-agent-remote:vps-url:planner"]',
  );
  const errBanner = document.querySelector('[data-testid="agents-remote-errors"]');
  if (!sshDetected || !urlDetected || !errBanner) {
    requestAnimationFrame(waitForPage);
    return;
  }
  requestAnimationFrame(() => requestAnimationFrame(() => settle()));
};
requestAnimationFrame(waitForPage);

(
  window as unknown as { remoteAgentsHarnessReady: Promise<void> }
).remoteAgentsHarnessReady = ready;
