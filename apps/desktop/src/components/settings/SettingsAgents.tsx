import { useRef, useState } from "react";
import { ImagePlus, RotateCcw } from "lucide-react";
import { unlockedAreas, type AgentScope } from "@lifequest/vault-core/pure";
import { AgentMark } from "@/components/ui/AgentMark";
import { Button } from "@/components/ui/Button";
import {
  clearAgentAvatar,
  prepareAgentAvatarFile,
  useAgentAvatar,
  writeAgentAvatar,
} from "@/lib/agent-avatars";
import { useOptionalAgents, type AgentEntry } from "@/state/AgentsProvider";
import { useVault } from "@/state/VaultProvider";

function AgentAvatarControls({
  agentId,
  agentName,
}: {
  agentId: string;
  agentName: string;
}) {
  const customAvatar = useAgentAvatar(agentId);
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [avatarError, setAvatarError] = useState<string | null>(null);

  async function onFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    // Clear the input so picking the same file again still triggers onChange.
    event.target.value = "";
    if (!file) return;
    setBusy(true);
    setAvatarError(null);
    try {
      const result = await prepareAgentAvatarFile(file);
      if (!result.ok) {
        setAvatarError(result.error);
        return;
      }
      writeAgentAvatar(agentId, result.dataUrl);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="settings-agent__avatar-controls">
      <input
        ref={inputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        className="settings-agent__avatar-input"
        aria-label={`${agentName}: choose profile picture`}
        data-testid={`agent-avatar-input-${agentId}`}
        onChange={(event) => void onFileChange(event)}
      />
      <div className="settings-agent__avatar-actions">
        <Button
          type="button"
          variant="outline"
          className="settings-agent__avatar-btn"
          disabled={busy}
          data-testid={`agent-avatar-pick-${agentId}`}
          onClick={() => inputRef.current?.click()}
        >
          <ImagePlus size={13} aria-hidden />
          <span>{customAvatar ? "Change picture" : "Choose picture"}</span>
        </Button>
        {customAvatar ? (
          <Button
            type="button"
            variant="ghost"
            className="settings-agent__avatar-btn"
            disabled={busy}
            data-testid={`agent-avatar-reset-${agentId}`}
            onClick={() => {
              setAvatarError(null);
              clearAgentAvatar(agentId);
            }}
          >
            <RotateCcw size={13} aria-hidden />
            <span>Reset</span>
          </Button>
        ) : null}
      </div>
      {avatarError ? (
        <span className="settings-agent__avatar-error" role="alert">
          {avatarError}
        </span>
      ) : null}
    </div>
  );
}

/**
 * Which areas each agent is offered in, and where entering an area selects it.
 *
 * "Shown in" is the visibility rule: no chips selected means every area. A
 * narrowed agent is simply absent from the switcher outside its areas, not
 * greyed out. "Default in" is a subset of that list, so an agent cannot be the
 * default for an area it is hidden in.
 */
export function SettingsAgents() {
  const agentsContext = useOptionalAgents();
  const { snapshot } = useVault();
  // The settings harness page mounts this panel without the agents provider.
  if (!agentsContext) return null;
  const { agents, setScopes, saving, error } = agentsContext;
  // An agent is offered in areas; the base `life` container is not a choice,
  // and locked areas stay invisible until unlocked.
  const domains = unlockedAreas(snapshot?.domains ?? []);

  function save(next: AgentEntry[]) {
    const scopes: AgentScope[] = next.map((agent) => ({
      agentId: agent.id,
      domains: agent.domains,
      defaultFor: agent.defaultFor,
    }));
    void setScopes(scopes);
  }

  function setDomains(agent: AgentEntry, domainsFor: string[]) {
    // A default that is no longer shown is not a default: prune it with the
    // visibility change rather than leaving a rule that can never fire.
    const defaultFor = agent.defaultFor.filter((slug) => domainsFor.includes(slug));
    save(agents.map((row) => (row.id === agent.id ? { ...row, domains: domainsFor, defaultFor } : row)));
  }

  function toggleVisible(agent: AgentEntry, slug: string) {
    if (agent.domains.length === 0) {
      // From "every domain" into a narrow list: start at this domain.
      setDomains(agent, [slug]);
      return;
    }
    const next = agent.domains.includes(slug)
      ? agent.domains.filter((entry) => entry !== slug)
      : [...agent.domains, slug];
    setDomains(agent, next);
  }

  function toggleDefault(agent: AgentEntry, slug: string) {
    const defaultFor = agent.defaultFor.includes(slug)
      ? agent.defaultFor.filter((entry) => entry !== slug)
      : [...agent.defaultFor, slug];
    save(agents.map((row) => (row.id === agent.id ? { ...row, defaultFor } : row)));
  }

  return (
    <section className="settings-agents" data-testid="settings-agents">
      <h3 className="settings-hermes__heading">Agents by area</h3>
      <p className="settings-card__desc">
        An agent with no areas selected is offered everywhere. An agent set as
        the default for an area is selected when you enter it.
      </p>
      {agents.map((agent) => {
        const shownDomains = domains.filter(
          (domain) => agent.domains.length === 0 || agent.domains.includes(domain.slug),
        );
        return (
          <div className="settings-agent" key={agent.id}>
            <div className="settings-agent__head">
              <span className="settings-agent__mark">
                <AgentMark
                  id={agent.id}
                  name={agent.name}
                  className={`settings-agent__mark-icon settings-agent__mark-icon--${agent.id}`}
                />
              </span>
              <div className="settings-agent__name">
                <strong>{agent.name}</strong>
                <span className="muted">{agent.blurb}</span>
              </div>
              <AgentAvatarControls agentId={agent.id} agentName={agent.name} />
            </div>

            <div className="settings-agent__group">
              <span className="settings-agent__label">Shown in</span>
              <div className="settings-agent__chips">
                <button
                  type="button"
                  className={
                    agent.domains.length === 0
                      ? "settings-chip settings-chip--on"
                      : "settings-chip"
                  }
                  aria-pressed={agent.domains.length === 0}
                  aria-label={`${agent.name}: all areas`}
                  disabled={saving}
                  onClick={() => setDomains(agent, [])}
                >
                  All areas
                </button>
                {domains.map((domain) => (
                  <button
                    key={domain.slug}
                    type="button"
                    className={
                      agent.domains.includes(domain.slug)
                        ? "settings-chip settings-chip--on"
                        : "settings-chip"
                    }
                    aria-pressed={agent.domains.includes(domain.slug)}
                    aria-label={`${agent.name}: ${domain.meta.name}`}
                    disabled={saving}
                    onClick={() => toggleVisible(agent, domain.slug)}
                  >
                    {domain.meta.name}
                  </button>
                ))}
              </div>
            </div>

            <div className="settings-agent__group">
              <span className="settings-agent__label">Default in</span>
              <div className="settings-agent__chips">
                {shownDomains.map((domain) => (
                    <button
                      key={domain.slug}
                      type="button"
                      className={
                        agent.defaultFor.includes(domain.slug)
                          ? "settings-chip settings-chip--on"
                          : "settings-chip"
                      }
                      aria-pressed={agent.defaultFor.includes(domain.slug)}
                      aria-label={`${agent.name}: default in ${domain.meta.name}`}
                      disabled={saving}
                      onClick={() => toggleDefault(agent, domain.slug)}
                    >
                      {domain.meta.name}
                  </button>
                ))}
              </div>
            </div>
          </div>
        );
      })}
      {error ? (
        <p className="settings-hermes__probe settings-hermes__probe--fail" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  );
}
