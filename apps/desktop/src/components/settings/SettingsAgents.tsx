import { useRef, useState } from "react";
import { ImagePlus, RotateCcw, Sparkles } from "lucide-react";
import { unlockedAreas, type AgentScope } from "@lifequest/vault-core/pure";
import { AgentMark } from "@/components/ui/AgentMark";
import { Button } from "@/components/ui/Button";
import {
  clearAgentAvatar,
  prepareAgentAvatarDataUrl,
  prepareAgentAvatarFile,
  useAgentAvatar,
  writeAgentAvatar,
} from "@/lib/agent-avatars";
import { api } from "@/lib/ipc";
import { useOptionalAgents, type AgentEntry } from "@/state/AgentsProvider";
import { useVault } from "@/state/VaultProvider";

/**
 * One agent's picture, and where it may come from.
 *
 * Two sources, in the order the operator would think of them: a picture they
 * choose from this machine, and the one Hermes Desktop already has for that
 * profile. The second exists because an agent is recognisable by the face it
 * wears everywhere else — a Hermes agent with a portrait in Hermes Desktop
 * should not arrive here as a letter. Both paths end in the same bounded store,
 * so what is saved is at most 256px whatever was pulled.
 */
function AgentAvatarControls({
  agentId,
  agentName,
  hermesProfile,
  hermesAvatarUrl,
}: {
  agentId: string;
  agentName: string;
  /**
   * The Hermes profile this row is, when the row is one agent rather than an
   * engine. Absent for Pi, which has no Hermes Desktop face to pull.
   */
  hermesProfile?: string;
  /**
   * The picture Hermes Desktop had for that profile when the agent list was
   * read. It only styles what the pull promises; the pull itself asks again, so
   * a portrait added in Hermes Desktop since then is still found.
   */
  hermesAvatarUrl?: string | null;
}) {
  const customAvatar = useAgentAvatar(agentId);
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [avatarError, setAvatarError] = useState<string | null>(null);
  const [avatarNotice, setAvatarNotice] = useState<string | null>(null);

  async function onFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    // Clear the input so picking the same file again still triggers onChange.
    event.target.value = "";
    if (!file) return;
    setBusy(true);
    setAvatarError(null);
    setAvatarNotice(null);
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

  /**
   * Take the picture Hermes Desktop already has for this profile.
   *
   * The pull is bounded before it is written, so a profile portrait cannot
   * arrive here at its original size. A profile with no picture says so instead
   * of silently doing nothing: an operator who pressed the button is owed the
   * reason it had no effect.
   */
  async function onPullFromHermes() {
    if (!hermesProfile) return;
    setBusy(true);
    setAvatarError(null);
    setAvatarNotice(null);
    try {
      const result = await api().hermesProfileAvatar(hermesProfile);
      if (!result.ok) {
        setAvatarError(sentenceFor(result.error));
        return;
      }
      if (!result.value) {
        setAvatarError(
          `Hermes Desktop has no picture for the ${hermesProfile} agent.`,
        );
        return;
      }
      const bounded = await prepareAgentAvatarDataUrl(result.value);
      if (!bounded.ok) {
        setAvatarError(bounded.error);
        return;
      }
      if (bounded.dataUrl === customAvatar) {
        setAvatarNotice(`This agent already wears the ${hermesProfile} picture.`);
        return;
      }
      writeAgentAvatar(agentId, bounded.dataUrl);
      setAvatarNotice(`Pulled the picture Hermes Desktop has for ${hermesProfile}.`);
    } catch (err) {
      setAvatarError(sentenceFor(err));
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
        {hermesProfile ? (
          <Button
            type="button"
            variant="outline"
            className="settings-agent__avatar-btn"
            disabled={busy}
            data-testid={`agent-avatar-pull-${agentId}`}
            aria-label={`${agentName}: use the picture Hermes Desktop has`}
            title={
              hermesAvatarUrl
                ? `Use the picture Hermes Desktop has for ${hermesProfile}`
                : `Ask Hermes Desktop for ${hermesProfile}'s picture`
            }
            onClick={() => void onPullFromHermes()}
          >
            <Sparkles size={13} aria-hidden />
            <span>Pull from Hermes</span>
          </Button>
        ) : null}
        {customAvatar ? (
          <Button
            type="button"
            variant="ghost"
            className="settings-agent__avatar-btn"
            disabled={busy}
            data-testid={`agent-avatar-reset-${agentId}`}
            onClick={() => {
              setAvatarError(null);
              setAvatarNotice(null);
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
      {avatarNotice ? (
        <span className="settings-hermes__note muted" role="status">
          {avatarNotice}
        </span>
      ) : null}
    </div>
  );
}

/** Every failure this panel reports is a sentence, whatever came back. */
function sentenceFor(err: unknown): string {
  const text =
    typeof err === "string" ? err.trim() : err instanceof Error ? err.message.trim() : "";
  if (!text) return "That picture could not be pulled.";
  return /[.!?]$/.test(text) ? text : `${text}.`;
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
                  className={`settings-agent__mark-icon settings-agent__mark-icon--${agent.icon}`}
                  fallbackAvatarUrl={agent.avatarDataUrl ?? null}
                />
              </span>
              <div className="settings-agent__name">
                <strong>{agent.name}</strong>
                <span className="muted">{agent.blurb}</span>
              </div>
              <AgentAvatarControls
                agentId={agent.id}
                agentName={agent.name}
                hermesProfile={agent.profile}
                hermesAvatarUrl={agent.avatarDataUrl ?? null}
              />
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
