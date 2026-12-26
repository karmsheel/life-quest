import "@/styles/personnel.css";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, Download, ImagePlus, RotateCcw } from "lucide-react";
import type { ConnectedAgent } from "@lifequest/vault-core";
import { unlockedAreas, type AgentScope } from "@lifequest/vault-core/pure";
import { api } from "@/lib/ipc";
import type {
  HarnessId,
  VaultAgentAddInput,
  VaultAgentProfile,
  VaultAgentsState,
} from "@/vite-env";
import { WingEyebrow } from "@/components/shell/WingEyebrow";
import { useDomainLens } from "@/components/shell/useActiveDomain";
import { AgentMark } from "@/components/ui/AgentMark";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Toggle } from "@/components/ui/Toggle";
import {
  clearAgentAvatar,
  prepareAgentAvatarDataUrl,
  prepareAgentAvatarFile,
  useAgentAvatar,
  useHermesDefaultAvatar,
  writeAgentAvatar,
} from "@/lib/agent-avatars";
import { useOptionalAgents, type AgentEntry } from "@/state/AgentsProvider";
import { useOptionalCompanion } from "@/state/CompanionProvider";
import { useVault } from "@/state/VaultProvider";

/**
 * The Agents studio.
 *
 * Three rosters share this page and they are deliberately drawn differently,
 * because they are not the same kind of thing:
 *
 *  - **In LifeQuest** — the agents this vault holds (`pi`, then one
 *    `hermes:<profile>` per Hermes agent bound to it). A card you edit: a
 *    picture, the areas it is shown in, the area it is the default for.
 *  - **Detected in Hermes Desktop** — the profiles found on this machine that
 *    this vault does NOT hold yet. A compact pickable grid: a face, a name, one
 *    button. Nothing there belongs to the vault until the operator adds it.
 *  - **External MCP agents** — a register of paired callers with real grants on
 *    them. Read down the page, not picked off a shelf.
 *
 * The scope chips write the vault's `agentScopes` through `AgentsProvider`, so
 * `settings.json` is the single record and the dock's switcher and Settings →
 * Hermes both follow the same click. No area rule is kept in this file.
 */
export function PersonnelStudio() {
  const { snapshot } = useVault();
  const vaultId = snapshot?.lifequest.id ?? null;
  const lens = useDomainLens();
  const domains = snapshot?.domains ?? [];
  // An agent is offered in areas; the base `life` container is not a choice, and
  // a locked area is invisible until it is unlocked.
  const liveAreas = unlockedAreas(domains);
  const lensAreaName =
    lens.kind === "domain"
      ? (domains.find((domain) => domain.slug === lens.slug)?.meta.name ?? lens.slug)
      : null;

  const agentsContext = useOptionalAgents();
  const companion = useOptionalCompanion();

  const [vaultState, setVaultState] = useState<VaultAgentsState | null>(null);
  /** The Hermes Desktop profiles found on this machine; null until the read lands. */
  const [discovered, setDiscovered] = useState<VaultAgentProfile[] | null>(null);
  /** The bridge could not answer at all (a harness page's stub, or a failure). */
  const [discoverUnavailable, setDiscoverUnavailable] = useState(false);
  const [discoverError, setDiscoverError] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  /** The Hermes profile a Remove click is asking about. */
  const [pendingRemove, setPendingRemove] = useState<string | null>(null);
  /** The Hermes agent an Add / Create click is confirming before binding. */
  const [pendingAdd, setPendingAdd] = useState<PendingAddAgent | null>(null);

  // —— External MCP agents: a different roster, never merged with the above ——
  const [mcpAgents, setMcpAgents] = useState<ConnectedAgent[]>([]);
  const [mcpLoading, setMcpLoading] = useState(true);
  const [invite, setInvite] = useState<MintedInvite | null>(null);
  const [unusedInvites, setUnusedInvites] = useState<UnusedInvite[]>([]);

  /**
   * Read this vault's agents. The sequence guard drops an answer that arrives
   * after a vault switch or a newer read — the binding it names belongs to the
   * vault that asked.
   */
  const readSeq = useRef(0);
  const readVaultAgents = useCallback(async () => {
    const seq = ++readSeq.current;
    try {
      const next = await api().vaultAgentsGet();
      if (seq !== readSeq.current) return;
      if (!isVaultAgentsState(next)) {
        // A harness page's bridge is a stub with no such read: the page says so
        // instead of inventing a binding.
        setVaultState(null);
        return;
      }
      setVaultState(next);
    } catch {
      if (seq !== readSeq.current) return;
      // The page keeps what it already shows; the discovery list still draws.
      setVaultState(null);
    }
  }, []);

  /**
   * Read the Hermes Desktop profiles installed on this machine.
   *
   * The auto-detect call is silent (no status line) because it runs on every
   * mount and every vault open: a page that announces itself every time the
   * operator walks past it is noise. The header's Scan button is the loud one,
   * and it is the only path that writes `data-testid`-visible feedback.
   */
  const scanHermes = useCallback(async (options?: { announce?: boolean }) => {
    const announce = options?.announce ?? false;
    setScanning(true);
    if (announce) {
      setError(null);
      setMessage(null);
    }
    try {
      const bridge = api();
      // A stub bridge from before this read existed answers unknown methods with
      // a promise-shaped nothing; the honest response is "not on this page".
      if (typeof bridge.hermesDiscoverProfiles !== "function") {
        setDiscoverUnavailable(true);
        setDiscoverError(null);
        setDiscovered([]);
        return;
      }
      const result = await bridge.hermesDiscoverProfiles();
      if (!result.ok) {
        setDiscoverUnavailable(false);
        setDiscoverError(sentenceFor(result.error));
        setDiscovered([]);
        return;
      }
      const rows = Array.isArray(result.value) ? result.value : [];
      setDiscoverUnavailable(false);
      setDiscoverError(null);
      setDiscovered(rows);
      if (announce) {
        setMessage(`Found ${rows.length} Hermes Desktop profile(s).`);
      }
    } catch (err) {
      setDiscoverUnavailable(true);
      setDiscovered([]);
      setDiscoverError(null);
      if (announce) setError(sentenceFor(err));
    } finally {
      setScanning(false);
    }
  }, []);

  const loadMcpAgents = useCallback(async () => {
    setMcpLoading(true);
    try {
      const result = await api().connectedAgentsList();
      setMcpAgents(result.ok ? result.value : []);
    } catch {
      setMcpAgents([]);
    }
    // The unused-invite list is separate: it lives in userData, not the vault.
    try {
      const invites = await api().connectedAgentsListInvites();
      setUnusedInvites(invites.ok ? invites.value : []);
    } catch {
      setUnusedInvites([]);
    } finally {
      setMcpLoading(false);
    }
  }, []);

  const refreshHarnesses = companion?.refreshHarnesses;
  /**
   * Detect on mount, and again whenever the open vault changes: the binding, the
   * installed profiles and their `usedBy` vaults are all answers about one vault,
   * so a vault switch is a new question rather than the same one.
   */
  useEffect(() => {
    void scanHermes();
    void readVaultAgents();
    void refreshHarnesses?.();
  }, [scanHermes, readVaultAgents, refreshHarnesses, vaultId]);

  useEffect(() => {
    void loadMcpAgents();
  }, [loadMcpAgents]);

  /**
   * Add a Hermes profile to this vault — a fresh agent the companion seeds, or
   * an installed one explicitly reused.
   *
   * Binding is not activation: main keeps the vault's harness, so the sentence
   * says what happened and leaves answering to the card's own Use now.
   */
  const addAgent = useCallback(
    async (
      input: VaultAgentAddInput,
      scopeChoice?: { domains: string[]; defaultFor: string[] },
    ) => {
      setBusyId(input.mode === "fresh" ? "create" : `add:${input.profile}`);
      setError(null);
      setMessage(null);
      try {
        const result = await api().vaultAgentsAddHermes({
          ...input,
          ...(scopeChoice && scopeChoice.domains.length > 0
            ? { domains: scopeChoice.domains }
            : {}),
        });
        if (!result.ok) {
          setError(sentenceFor(result.error));
          return;
        }
        const addedProfile =
          input.mode === "existing"
            ? input.profile
            : (result.value.hermesProfiles?.at(-1) ??
              result.value.hermesProfile ??
              null);
        const addedAgentId = addedProfile ? `hermes:${addedProfile}` : null;
        if (
          addedAgentId &&
          scopeChoice &&
          (scopeChoice.domains.length > 0 || scopeChoice.defaultFor.length > 0) &&
          agentsContext
        ) {
          const baseScopes: AgentScope[] = agentsContext.agents
            .filter((row) => row.id !== addedAgentId)
            .map((row) => ({
              agentId: row.id,
              domains: row.domains,
              // If the new agent was chosen as default in an area, clear that
              // area from existing defaults so the new agent unambiguously wins.
              defaultFor: row.defaultFor.filter(
                (slug) => !scopeChoice.defaultFor.includes(slug),
              ),
            }));
          baseScopes.push({
            agentId: addedAgentId,
            domains: scopeChoice.domains,
            defaultFor: scopeChoice.defaultFor,
          });
          await agentsContext.setScopes(baseScopes);
        }
        // The dock's pill list and Settings → Hermes read the same binding, and
        // the discovery list is a question about what is NOT in the vault yet.
        await companion?.refreshHarnesses();
        await readVaultAgents();
        await scanHermes();
        await loadMcpAgents();
        setPendingAdd(null);
        setMessage(
          input.mode === "fresh"
            ? "A new Hermes agent was created for this vault. Use now to make it the agent here."
            : `${labelOfProfileRef(input.profile)} was added to this vault. Use now to make it the agent here.`,
        );
      } catch (err) {
        setError(sentenceFor(err));
      } finally {
        setBusyId(null);
      }
    },
    [agentsContext, companion, loadMcpAgents, readVaultAgents, scanHermes],
  );

  const removeAgent = useCallback(
    async (profile: string) => {
      setBusyId(`remove:${profile}`);
      setError(null);
      setMessage(null);
      try {
        const result = await api().vaultAgentsRemoveHermes(profile);
        if (!result.ok) {
          setError(sentenceFor(result.error));
          return;
        }
        await companion?.refreshHarnesses();
        await readVaultAgents();
        await scanHermes();
        await loadMcpAgents();
        setMessage(`${labelOfProfileRef(profile)} was removed from this vault.`);
      } catch (err) {
        setError(sentenceFor(err));
      } finally {
        setBusyId(null);
        setPendingRemove(null);
      }
    },
    [companion, loadMcpAgents, readVaultAgents, scanHermes],
  );

  const useNow = useCallback(
    async (id: string) => {
      setBusyId(`use:${id}`);
      setError(null);
      setMessage(null);
      try {
        // The provider's signature names the two engine ids; main accepts the
        // `hermes:<profile>` choices too, which is the cast the dock's own
        // switcher makes for exactly this call.
        await companion?.switchHarness(id as HarnessId);
      } catch (err) {
        setError(sentenceFor(err));
      } finally {
        setBusyId(null);
      }
    },
    [companion],
  );

  async function grant(
    agent: ConnectedAgent,
    patch: {
      access?: "read" | "write";
      domainSlugs?: string[];
      schedule?: boolean;
    },
  ) {
    setBusyId(`mcp:${agent.id}`);
    setError(null);
    setMessage(null);
    try {
      const result = await api().connectedAgentsUpdate(agent.id, patch);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setMessage(`Updated ${agent.name}.`);
      await loadMcpAgents();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to update agent access",
      );
    } finally {
      setBusyId(null);
    }
  }

  function toggleArea(agent: ConnectedAgent, slug: string, on: boolean) {
    const next = on
      ? [...agent.domainSlugs, slug]
      : agent.domainSlugs.filter((entry) => entry !== slug);
    void grant(agent, { domainSlugs: next });
  }

  async function revoke(agent: ConnectedAgent) {
    setBusyId(`mcp:${agent.id}`);
    setError(null);
    setMessage(null);
    try {
      const result = await api().connectedAgentsRevoke(agent.id);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setMessage(`Revoked ${agent.name}.`);
      await loadMcpAgents();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to revoke agent");
    } finally {
      setBusyId(null);
    }
  }

  async function mint() {
    setBusyId("invite");
    setError(null);
    setMessage(null);
    try {
      const result = await api().connectedAgentsInvite();
      if (!result.ok) {
        setError(result.error);
        return;
      }
      // Shown once. The vault keeps only the hash, so there is no second read.
      setInvite({
        id: result.value.id,
        code: result.value.code,
        expiresAt: result.value.expiresAt,
      });
      await loadMcpAgents();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to mint an invite");
    } finally {
      setBusyId(null);
    }
  }

  async function dropInvite(id: string) {
    // Named by id. An invite that is already used, or unknown, comes back as a
    // failure rather than a silent success — the code is still there.
    setBusyId(`invite:${id}`);
    setError(null);
    setMessage(null);
    try {
      const result = await api().connectedAgentsDropInvite(id);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setInvite((prev) => (prev && prev.id === id ? null : prev));
      setMessage("Dropped the unused invite.");
      await loadMcpAgents();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to drop the invite");
    } finally {
      setBusyId(null);
    }
  }

  const studioAgents = agentsContext?.agents ?? [];
  // The agent answering is offered first: at a lens narrower than "every area" a
  // hidden agent is still listed (it is in this vault), just ordered after the
  // ones this area offers.
  const orderedAgents = [...studioAgents].sort(
    (a, b) => Number(b.visible) - Number(a.visible),
  );
  const saving = agentsContext?.saving ?? false;
  const answeringId = companion?.harness ?? null;

  const vaultProfiles = profileNamesOf(vaultState, studioAgents);
  const detected = (discovered ?? []).filter(
    (profile) => !vaultProfiles.has(profile.name),
  );

  function saveScopes(next: AgentEntry[]) {
    const scopes: AgentScope[] = next.map((agent) => ({
      agentId: agent.id,
      domains: agent.domains,
      defaultFor: agent.defaultFor,
    }));
    void agentsContext?.setScopes(scopes);
  }

  function setDomains(agent: AgentEntry, nextDomains: string[]) {
    // A default that is no longer shown is not a default: prune it with the
    // visibility change rather than leaving a rule that can never fire.
    const defaultFor = agent.defaultFor.filter((slug) =>
      nextDomains.includes(slug),
    );
    saveScopes(
      studioAgents.map((row) =>
        row.id === agent.id ? { ...row, domains: nextDomains, defaultFor } : row,
      ),
    );
  }

  function toggleShown(agent: AgentEntry, slug: string) {
    // No area named is the "All areas" chip: the escape from the list, written
    // as the empty list rather than as a member of it.
    if (slug === "") {
      setDomains(agent, []);
      return;
    }
    if (agent.domains.length === 0) {
      // From "every area" into a narrow list: start at this area.
      setDomains(agent, [slug]);
      return;
    }
    const next = agent.domains.includes(slug)
      ? agent.domains.filter((entry) => entry !== slug)
      : [...agent.domains, slug];
    // Off the last area is "every area" again, which is what the All areas chip
    // then lights to say.
    setDomains(agent, next);
  }

  function toggleDefault(agent: AgentEntry, slug: string) {
    const defaultFor = agent.defaultFor.includes(slug)
      ? agent.defaultFor.filter((entry) => entry !== slug)
      : [...agent.defaultFor, slug];
    saveScopes(
      studioAgents.map((row) =>
        row.id === agent.id ? { ...row, defaultFor } : row,
      ),
    );
  }

  const busy = busyId !== null;

  return (
    <div className="personnel-studio">
      <header className="personnel-studio__header">
        <WingEyebrow page="Agents" />
        <h1 className="stub-page__title">Agents</h1>
        <p className="personnel-studio__desc muted">
          Detect your Hermes Desktop agents, add them to this vault, assign
          areas, and manage pictures.
        </p>
        <div className="personnel-studio__section-actions">
          <Button to="/settings?tab=hermes" variant="outline">
            Settings → Hermes
          </Button>
          <Button
            variant="primary"
            data-testid="agents-scan-btn"
            disabled={scanning}
            onClick={() => void scanHermes({ announce: true })}
          >
            {scanning ? "Scanning…" : "Scan Hermes agents"}
          </Button>
        </div>
      </header>

      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}
      {message ? (
        <p className="form-message" role="status">
          {message}
        </p>
      ) : null}

      {discoverUnavailable ? (
        <div className="personnel-studio__banner" role="status">
          <p className="muted">
            This page cannot read the Hermes Desktop profiles. Open it in the
            app — Settings still lists the agents this vault holds.
          </p>
          <Button to="/settings?tab=hermes" variant="outline">
            Go to Settings
          </Button>
        </div>
      ) : null}

      {/* —— 1. In LifeQuest: this vault's own roster —— */}
      <section className="personnel-studio__section" data-testid="agents-in-lifequest">
        <div className="personnel-studio__section-head">
          <h2 className="personnel-studio__section-title">In LifeQuest</h2>
        </div>
        <p className="personnel-studio__section-note">
          Every agent added to this vault. A lit chip is an area the agent is
          offered in; no chip lit means every area.
          {lensAreaName ? ` You are in ${lensAreaName}, so its agents are listed first.` : ""}
        </p>

        {!agentsContext ? (
          <p className="personnel-studio__empty">
            The agent list is not available on this page.
          </p>
        ) : orderedAgents.length === 0 ? (
          <div className="agents-grid">
            <article className="agent-card agent-card--empty">
              <p className="agent-card__blurb">
                No agents in this vault yet. Add one from the list below.
              </p>
            </article>
          </div>
        ) : (
          <div className="agents-grid">
            {orderedAgents.map((agent) => (
              <AgentCard
                key={agent.id}
                agent={agent}
                areas={liveAreas}
                answering={agent.active || agent.id === answeringId}
                switching={companion?.switching === agent.id}
                saving={saving}
                busy={busy}
                sharedWith={sharedProfilesOf(agent, discovered, vaultState)}
                onToggleShown={toggleShown}
                onToggleDefault={toggleDefault}
                onUseNow={(id) => void useNow(id)}
                onRemove={(profile) => {
                  setError(null);
                  setMessage(null);
                  setPendingRemove(profile);
                }}
              />
            ))}
          </div>
        )}
      </section>

      {/* —— 2. Detected in Hermes Desktop: candidates, not members —— */}
      <section className="personnel-studio__section" data-testid="agents-detected">
        <div className="personnel-studio__section-head">
          <h2 className="personnel-studio__section-title">
            Detected in Hermes Desktop
          </h2>
          <div className="personnel-studio__section-actions">
            <Button
              variant="primary"
              data-testid="agents-create-fresh"
              disabled={busy}
              onClick={() => {
                setError(null);
                setMessage(null);
                setPendingAdd({ mode: "fresh" });
              }}
            >
              Create new Hermes agent
            </Button>
          </div>
        </div>
        <p className="personnel-studio__section-note">
          Hermes Desktop profiles on this machine and on remote SSH or token
          connections saved in Hermes Desktop. Memory, skills and knowledge
          travel with a profile, so a reused one is shared with every vault it
          already works on.
        </p>

        {discoverError ? (
          <p className="form-error" role="alert">
            {discoverError}
          </p>
        ) : null}

        {vaultState?.remoteConnectionErrors &&
        vaultState.remoteConnectionErrors.length > 0 ? (
          <div
            className="personnel-studio__section-note"
            role="status"
            data-testid="agents-remote-errors"
          >
            {vaultState.remoteConnectionErrors.map((entry) => (
              <p key={entry.connectionId} className="agent-card__meta">
                Could not reach {entry.label}: {entry.error}
              </p>
            ))}
          </div>
        ) : null}

        {discovered === null ? (
          <p className="personnel-studio__empty" role="status">
            Reading the Hermes Desktop profiles on this machine…
          </p>
        ) : !discoverUnavailable && detected.length === 0 ? (
          <p className="personnel-studio__empty">
            {discovered.length === 0
              ? "No Hermes Desktop profiles were found on this machine."
              : "Every profile found on this machine is already in this vault."}
          </p>
        ) : !discoverUnavailable ? (
          <div className="agent-discover">
            <div className="agent-discover__head">
              <p className="personnel-studio__section-note">
                {detected.length} profile{detected.length === 1 ? "" : "s"} not in
                this vault.
              </p>
            </div>
            <div className="agent-discover__grid">
              {detected.map((profile) => (
                <DetectedCard
                  key={profile.name}
                  profile={profile}
                  vaultId={vaultState?.vaultId ?? null}
                  busy={busyId === `add:${profile.name}`}
                  disabled={busy}
                  onAdd={() => {
                    setError(null);
                    setMessage(null);
                    setPendingAdd({ mode: "existing", profile });
                  }}
                />
              ))}
            </div>
          </div>
        ) : null}
      </section>

      {/* —— 3. External MCP agents: a register of grants —— */}
      <section className="personnel-studio__section" data-testid="agents-mcp">
        <div className="personnel-studio__section-head">
          <h2 className="personnel-studio__section-title">
            External MCP agents
          </h2>
          <div className="personnel-studio__section-actions">
            <Button
              variant="outline"
              disabled={mcpLoading}
              onClick={() => void loadMcpAgents()}
            >
              Refresh
            </Button>
            <Button
              variant="primary"
              disabled={busyId === "invite"}
              onClick={() => void mint()}
            >
              {busyId === "invite" ? "Minting…" : "Invite an agent"}
            </Button>
          </div>
        </div>
        <p className="personnel-studio__section-note">
          Agents paired over MCP. A caller is approved in Decisions; the grants
          below say what it may read, write and schedule while it is here.
        </p>

        {invite ? (
          <div
            className="personnel-studio__invite"
            role="status"
            data-page-context="ignore"
          >
            <p className="muted">
              Send this code to the agent. It is shown once and expires{" "}
              {new Date(invite.expiresAt).toLocaleString()}.
            </p>
            <code className="personnel-studio__code">{invite.code}</code>
            <div className="personnel-studio__section-actions">
              <Button
                variant="outline"
                destructive
                disabled={busyId === `invite:${invite.id}`}
                onClick={() => void dropInvite(invite.id)}
              >
                Drop
              </Button>
            </div>
          </div>
        ) : null}

        {mcpLoading ? (
          <p className="personnel-studio__empty">Loading connected agents…</p>
        ) : mcpAgents.length === 0 && unusedInvites.length === 0 ? (
          <p className="personnel-studio__empty">
            No connected agents. Invite one, or open the local door with a new
            bearer and a name to file a pairing Decision.
          </p>
        ) : (
          <div className="agent-mcp">
            {mcpAgents.map((agent) => (
              <div
                key={agent.id}
                className={
                  agent.status === "pending"
                    ? "agent-mcp__row agent-mcp__row--pending"
                    : "agent-mcp__row"
                }
                data-testid={`mcp-agent-${agent.id}`}
              >
                <div className="agent-mcp__body">
                  <div className="agent-mcp__head">
                    <span className="agent-mcp__name">{agent.name}</span>
                    <span className={statusClassOf(agent.status)}>
                      {statusLabelOf(agent.status)}
                    </span>
                  </div>
                  <p className="agent-mcp__meta">
                    {agent.fingerprint} · {agent.door} door
                  </p>

                  {agent.status === "pending" ? (
                    // The pairing Decision in Decisions is where a caller's
                    // approval happens. There is deliberately no approve control
                    // on this row.
                    <p className="agent-mcp__meta">Waiting for approval</p>
                  ) : (
                    <div className="agent-mcp__grants">
                      <fieldset className="agent-mcp__areas">
                        <legend className="agent-mcp__legend">Areas</legend>
                        {liveAreas.length === 0 ? (
                          <span className="agent-mcp__meta">No live areas.</span>
                        ) : (
                          liveAreas.map((area) => (
                            <label
                              key={area.slug}
                              className="agent-mcp__check"
                            >
                              <input
                                type="checkbox"
                                checked={agent.domainSlugs.includes(area.slug)}
                                disabled={busyId === `mcp:${agent.id}`}
                                onChange={(event) =>
                                  toggleArea(
                                    agent,
                                    area.slug,
                                    event.target.checked,
                                  )
                                }
                              />
                              <span>{area.meta.name}</span>
                            </label>
                          ))
                        )}
                      </fieldset>

                      <div className="agent-mcp__switch">
                        <Toggle
                          checked={agent.access === "write"}
                          label={`${agent.name}: allow writes`}
                          caption="Write"
                          disabled={busyId === `mcp:${agent.id}`}
                          onChange={(next) =>
                            void grant(agent, { access: next ? "write" : "read" })
                          }
                        />
                      </div>

                      <div className="agent-mcp__switch">
                        <Toggle
                          checked={agent.schedule}
                          label={`${agent.name}: allow scheduling`}
                          caption="Schedule"
                          disabled={busyId === `mcp:${agent.id}`}
                          onChange={(next) =>
                            void grant(agent, { schedule: next })
                          }
                        />
                      </div>
                    </div>
                  )}
                </div>

                <div className="agent-mcp__actions">
                  {agent.status === "active" ? (
                    <Button
                      variant="outline"
                      destructive
                      disabled={busyId === `mcp:${agent.id}`}
                      onClick={() => void revoke(agent)}
                    >
                      {busyId === `mcp:${agent.id}` ? "…" : "Revoke"}
                    </Button>
                  ) : null}
                </div>
              </div>
            ))}

            {unusedInvites.map((row) => (
              <div key={row.id} className="agent-mcp__row">
                <div className="agent-mcp__body">
                  <div className="agent-mcp__head">
                    <span className="agent-mcp__name">Unused invite</span>
                    <span className="agent-card__status">Not used yet</span>
                  </div>
                  <p className="agent-mcp__meta">
                    expires {new Date(row.expiresAt).toLocaleString()}
                  </p>
                </div>
                <div className="agent-mcp__actions">
                  <Button
                    variant="outline"
                    destructive
                    disabled={busyId === `invite:${row.id}`}
                    onClick={() => void dropInvite(row.id)}
                  >
                    {busyId === `invite:${row.id}` ? "…" : "Drop"}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <AddAgentConfirmModal
        target={pendingAdd}
        areas={liveAreas}
        vaultId={vaultState?.vaultId ?? null}
        busy={busy}
        onConfirm={(input, scopeChoice) => void addAgent(input, scopeChoice)}
        onCancel={() => {
          if (!busy) setPendingAdd(null);
        }}
      />

      <ConfirmDialog
        open={pendingRemove !== null}
        title="Remove this agent from the vault?"
        message={
          pendingRemove
            ? pendingRemove.startsWith("remote:")
              ? `${labelOfProfileRef(pendingRemove)} stops being offered here, and its scoped MCP grant for this vault is revoked. The remote Hermes profile, chats, memory and skills stay untouched on its machine.`
              : `${pendingRemove} stops being offered here. Its Hermes Desktop profile, chats, memory and skills stay on this machine, and its other vaults are untouched.`
            : ""
        }
        confirmLabel="Remove"
        destructive
        onConfirm={() => {
          if (pendingRemove) void removeAgent(pendingRemove);
        }}
        onCancel={() => setPendingRemove(null)}
      />
    </div>
  );
}

/**
 * One agent this vault holds.
 *
 * The picture is a control: pressing the disc opens the picker, and the three
 * picture sources resolve in `AgentMark`'s order — a LifeQuest choice, then the
 * Hermes Desktop picture, then the shipped mark. The card never names a source
 * it cannot prove, so the meta line reads the same stores the disc does.
 */
function AgentCard({
  agent,
  areas,
  answering,
  switching,
  saving,
  busy,
  sharedWith,
  onToggleShown,
  onToggleDefault,
  onUseNow,
  onRemove,
}: {
  agent: AgentEntry;
  areas: { slug: string; meta: { name: string } }[];
  answering: boolean;
  switching: boolean;
  saving: boolean;
  busy: boolean;
  sharedWith: { vaultId: string; vaultName: string }[];
  onToggleShown: (agent: AgentEntry, slug: string) => void;
  onToggleDefault: (agent: AgentEntry, slug: string) => void;
  onUseNow: (id: string) => void;
  onRemove: (profile: string) => void;
}) {
  const customAvatar = useAgentAvatar(agent.id);
  const hermesAvatar = useHermesDefaultAvatar(agent.id);
  const fileRef = useRef<HTMLInputElement>(null);
  const [pulling, setPulling] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  const profile =
    agent.profile ??
    (agent.id.startsWith("hermes:") ? agent.id.slice("hermes:".length) : null);
  const isHermesProfile = profile !== null;
  // "Shown in" empty means every area, so the default list is every area too.
  const shownAreas =
    agent.domains.length === 0
      ? areas
      : areas.filter((area) => agent.domains.includes(area.slug));
  const pictureSource = customAvatar
    ? "Custom picture"
    : hermesAvatar || agent.avatarDataUrl
      ? "Hermes Desktop picture"
      : "Default mark";
  const badge = answering
    ? { text: "Answering", cls: "agent-card__status agent-card__status--active" }
    : !isHermesProfile
      ? { text: "Built-in", cls: "agent-card__status" }
      : { text: "Ready", cls: "agent-card__status" };

  async function onFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    // Clear the input so picking the same file again still triggers onChange.
    event.target.value = "";
    if (!file) return;
    setFailed(false);
    setNotice(null);
    const result = await prepareAgentAvatarFile(file);
    if (!result.ok) {
      setFailed(true);
      setNotice(result.error);
      return;
    }
    writeAgentAvatar(agent.id, result.dataUrl);
    setNotice("Picture saved.");
  }

  /**
   * Copy the Hermes Desktop picture into this vault's picture store.
   *
   * The copy is bounded exactly like a picked file, so a 2000px portrait cannot
   * spend the origin's storage on one round face; a profile with no picture in
   * Hermes Desktop says so instead of clearing the one the agent wears.
   */
  async function pullFromHermes() {
    if (!profile) return;
    setPulling(true);
    setFailed(false);
    setNotice(null);
    try {
      const result = await api().hermesProfileAvatar(profile);
      if (!result.ok) {
        setFailed(true);
        setNotice(sentenceFor(result.error));
        return;
      }
      if (!result.value) {
        setFailed(true);
        setNotice(`Hermes Desktop has no picture for ${profile}.`);
        return;
      }
      const prepared = await prepareAgentAvatarDataUrl(result.value);
      if (!prepared.ok) {
        setFailed(true);
        setNotice(prepared.error);
        return;
      }
      writeAgentAvatar(agent.id, prepared.dataUrl);
      setNotice(`Pulled the Hermes Desktop picture for ${profile}.`);
    } catch (err) {
      setFailed(true);
      setNotice(sentenceFor(err));
    } finally {
      setPulling(false);
    }
  }

  return (
    <article
      className={answering ? "agent-card agent-card--active" : "agent-card"}
      data-testid={`agent-card-${agent.id}`}
      data-shown={agent.visible ? "true" : "false"}
      data-answering={answering ? "true" : "false"}
    >
      <div className="agent-card__head">
        <button
          type="button"
          className="agent-card__avatar-btn"
          aria-label={`${agent.name}: change picture`}
          data-testid={`agent-avatar-pick-${agent.id}`}
          onClick={() => fileRef.current?.click()}
        >
          <span className="agent-card__avatar">
            <AgentMark
              id={agent.id}
              name={agent.name}
              fallbackAvatarUrl={agent.avatarDataUrl ?? null}
              className=""
            />
          </span>
        </button>

        <div className="agent-card__names">
          <span
            className={agent.visible ? "agent-card__name" : "agent-card__name muted"}
          >
            {agent.name}
          </span>
          <p className="agent-card__meta">
            {agent.remote
              ? `${agent.remote.label} · ${agent.remote.kind === "ssh" ? "SSH" : "Remote"}`
              : agent.id}{" "}
            · {pictureSource}
          </p>
        </div>

        <span className={badge.cls}>{badge.text}</span>
      </div>

      <input
        ref={fileRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        className="visually-hidden"
        tabIndex={-1}
        aria-label={`${agent.name}: choose profile picture`}
        data-testid={`agent-avatar-input-${agent.id}`}
        onChange={(event) => void onFileChange(event)}
      />

      {sharedWith.length > 0 ? (
        <p className="agent-card__blurb" role="alert">
          <AlertTriangle size={12} aria-hidden /> Also used by{" "}
          {namesOf(sharedWith)}. Memory, skills and knowledge are shared between
          those vaults and this one.
        </p>
      ) : null}

      <div className="agent-card__group">
        <span className="agent-card__label">Shown in</span>
        <div className="agent-card__chips">
          <button
            type="button"
            className={
              agent.domains.length === 0 ? "agent-chip agent-chip--on" : "agent-chip"
            }
            aria-pressed={agent.domains.length === 0}
            aria-label={`${agent.name}: all areas`}
            data-testid={`agent-chip-all-${agent.id}`}
            disabled={saving}
            onClick={() => onToggleShown(agent, "")}
          >
            All areas
          </button>
          {areas.map((area) => (
            <button
              key={area.slug}
              type="button"
              className={
                agent.domains.includes(area.slug)
                  ? "agent-chip agent-chip--on"
                  : "agent-chip"
              }
              aria-pressed={agent.domains.includes(area.slug)}
              aria-label={`${agent.name}: ${area.meta.name}`}
              data-testid={`agent-chip-${area.slug}-${agent.id}`}
              disabled={saving}
              onClick={() => onToggleShown(agent, area.slug)}
            >
              {area.meta.name}
            </button>
          ))}
        </div>
      </div>

      <div className="agent-card__group">
        <span className="agent-card__label">Default in</span>
        <div className="agent-card__chips">
          {shownAreas.length === 0 ? (
            <span className="agent-card__meta">No areas to default in yet.</span>
          ) : (
            shownAreas.map((area) => (
              <button
                key={area.slug}
                type="button"
                className={
                  agent.defaultFor.includes(area.slug)
                    ? "agent-chip agent-chip--on"
                    : "agent-chip"
                }
                aria-pressed={agent.defaultFor.includes(area.slug)}
                aria-label={`${agent.name}: default in ${area.meta.name}`}
                data-testid={`agent-default-${area.slug}-${agent.id}`}
                disabled={saving}
                onClick={() => onToggleDefault(agent, area.slug)}
              >
                {area.meta.name}
              </button>
            ))
          )}
        </div>
      </div>

      <div className="agent-card__actions">
        <Button
          variant="outline"
          data-testid={`agent-avatar-choose-${agent.id}`}
          onClick={() => fileRef.current?.click()}
        >
          <ImagePlus size={13} aria-hidden />
          <span>{customAvatar ? "Change picture" : "Choose picture"}</span>
        </Button>

        {isHermesProfile && !agent.remote ? (
          <Button
            variant="ghost"
            data-testid={`agent-pull-avatar-${agent.id}`}
            disabled={pulling}
            onClick={() => void pullFromHermes()}
          >
            <Download size={13} aria-hidden />
            <span>{pulling ? "Pulling…" : "Pull from Hermes"}</span>
          </Button>
        ) : null}

        {customAvatar ? (
          <Button
            variant="ghost"
            data-testid={`agent-avatar-reset-${agent.id}`}
            onClick={() => {
              setFailed(false);
              setNotice(null);
              clearAgentAvatar(agent.id);
            }}
          >
            <RotateCcw size={13} aria-hidden />
            <span>Reset</span>
          </Button>
        ) : null}

        {answering ? null : (
          <Button
            variant="primary"
            data-testid={`agent-use-${agent.id}`}
            disabled={busy}
            onClick={() => onUseNow(agent.id)}
          >
            {switching ? "Starting…" : "Use now"}
          </Button>
        )}

        {isHermesProfile && profile ? (
          <Button
            variant="outline"
            destructive
            data-testid={`agent-remove-${agent.id}`}
            disabled={busy}
            onClick={() => onRemove(profile)}
          >
            Remove
          </Button>
        ) : null}
      </div>

      {notice ? (
        <p
          className={failed ? "form-error" : "form-message"}
          role={failed ? "alert" : "status"}
        >
          {notice}
        </p>
      ) : null}
    </article>
  );
}

/**
 * One profile found on this machine and not in this vault.
 *
 * The shared-memory note is not a footnote: a profile with a non-empty `usedBy`
 * says, before the button is pressed, which vaults would share its memory,
 * skills and knowledge.
 */
function DetectedCard({
  profile,
  vaultId,
  busy,
  disabled,
  onAdd,
}: {
  profile: VaultAgentProfile;
  vaultId: string | null;
  busy: boolean;
  disabled: boolean;
  onAdd: (profile: string) => void;
}) {
  const bareName = profile.profileName ?? bareProfileOf(profile.name);
  const name = profile.displayName || humanize(bareName);
  const isRemote = Boolean(profile.source && profile.source.kind !== "local");
  const sourceBadge =
    isRemote && profile.source
      ? `${profile.source.label} · ${profile.source.kind === "ssh" ? "SSH" : "Remote"}`
      : null;
  const sharedWith = otherVaults(profile.usedBy, vaultId);
  const marks = [
    sourceBadge,
    profile.hasSoul ? "SOUL" : null,
    profile.avatarDataUrl ? "Avatar found" : null,
  ].filter((mark): mark is string => mark !== null);

  return (
    <div
      className="agent-discover__card"
      data-testid={`detected-agent-${profile.name}`}
      data-remote={isRemote ? profile.source?.kind : undefined}
    >
      <span className="agent-discover__avatar">
        <AgentMark
          id={`hermes:${profile.name}`}
          name={name}
          fallbackAvatarUrl={profile.avatarDataUrl}
          className=""
        />
      </span>
      <span className="agent-discover__names">
        <span className="agent-discover__name">{name}</span>
        <span className="agent-discover__id">
          {bareName}
          {marks.length > 0 ? ` · ${marks.join(" · ")}` : ""}
        </span>
        {sharedWith.length > 0 ? (
          <span
            className="agent-discover__id"
            role="alert"
            data-testid={`detected-shared-${profile.name}`}
          >
            <AlertTriangle size={11} aria-hidden /> Also used by{" "}
            {namesOf(sharedWith)}
          </span>
        ) : null}
      </span>
      <span className="agent-discover__actions">
        <Button
          variant="primary"
          data-testid={`add-detected-${profile.name}`}
          disabled={disabled}
          onClick={() => onAdd(profile.name)}
        >
          {busy ? "Adding…" : "Add to LifeQuest"}
        </Button>
      </span>
    </div>
  );
}

type PendingAddAgent =
  | { mode: "fresh" }
  | { mode: "existing"; profile: VaultAgentProfile };

/**
 * Confirmation modal before binding a Hermes agent into this vault.
 *
 * Adding an agent grants it access to vault areas (and optionally makes it the
 * default responder for chosen areas). Putting those choices in a confirmation
 * step keeps the operator deliberate before the profile enters the roster and
 * surfaces any shared-memory warning right where they confirm.
 */
function AddAgentConfirmModal({
  target,
  areas,
  vaultId,
  busy,
  onConfirm,
  onCancel,
}: {
  target: PendingAddAgent | null;
  areas: readonly { slug: string; meta: { name: string } }[];
  vaultId: string | null;
  busy: boolean;
  onConfirm: (
    input: VaultAgentAddInput,
    scope: { domains: string[]; defaultFor: string[] },
  ) => void;
  onCancel: () => void;
}) {
  const titleId = useId();
  const descId = useId();
  const [selectedDomains, setSelectedDomains] = useState<string[]>([]);
  const [defaultFor, setDefaultFor] = useState<string[]>([]);

  useEffect(() => {
    if (!target) return;
    setSelectedDomains([]);
    setDefaultFor([]);
  }, [target]);

  useEffect(() => {
    if (!target) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || busy) return;
      event.preventDefault();
      onCancel();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [target, busy, onCancel]);

  if (!target) return null;

  const isExisting = target.mode === "existing";
  const profile = isExisting ? target.profile : null;
  const bareName = profile ? (profile.profileName ?? bareProfileOf(profile.name)) : null;
  const displayName = profile
    ? profile.displayName || humanize(bareName ?? profile.name)
    : "New Hermes agent";
  const remoteSource =
    profile?.source && profile.source.kind !== "local" ? profile.source : null;
  const sharedWith = profile ? otherVaults(profile.usedBy, vaultId) : [];
  const accessibleAreas =
    selectedDomains.length === 0
      ? areas
      : areas.filter((area) => selectedDomains.includes(area.slug));

  const toggleArea = (slug: string) => {
    if (slug === "") {
      setSelectedDomains([]);
      return;
    }
    const next =
      selectedDomains.length === 0
        ? [slug]
        : selectedDomains.includes(slug)
          ? selectedDomains.filter((entry) => entry !== slug)
          : [...selectedDomains, slug];
    setSelectedDomains(next);
    if (next.length > 0) {
      setDefaultFor((prev) => prev.filter((entry) => next.includes(entry)));
    }
  };

  const toggleDefaultArea = (slug: string) => {
    setDefaultFor((prev) =>
      prev.includes(slug) ? prev.filter((entry) => entry !== slug) : [...prev, slug],
    );
  };

  const handleConfirm = () => {
    const input: VaultAgentAddInput = isExisting
      ? { mode: "existing", profile: target.profile.name }
      : { mode: "fresh" };
    onConfirm(input, { domains: selectedDomains, defaultFor });
  };

  return createPortal(
    <div
      className="confirm-dialog-backdrop"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget && !busy) onCancel();
      }}
    >
      <div
        className="confirm-dialog add-agent-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descId}
        data-testid="add-agent-dialog"
      >
        <div className="add-agent-dialog__head">
          <span className="add-agent-dialog__avatar">
            <AgentMark
              id={profile ? `hermes:${profile.name}` : "hermes"}
              name={displayName}
              fallbackAvatarUrl={profile?.avatarDataUrl ?? null}
              className=""
            />
          </span>
          <div className="add-agent-dialog__titles">
            <h2 className="confirm-dialog__title" id={titleId}>
              {isExisting
                ? `Add ${displayName} to this vault?`
                : "Create a new Hermes agent?"}
            </h2>
            <p className="confirm-dialog__message" id={descId}>
              {isExisting
                ? remoteSource
                  ? `Choose which areas ${displayName} (${bareName} on ${remoteSource.label}) can access and where it should answer by default.`
                  : `Choose which areas ${displayName} (${profile?.name}) can access and where it should answer by default.`
                : "Choose which areas this new Hermes agent can access and where it should answer by default."}
            </p>
          </div>
        </div>

        {remoteSource?.kind === "ssh" ? (
          <p
            className="personnel-studio__section-note"
            data-testid="add-agent-remote-mcp-note"
          >
            LifeQuest will auto-tunnel vault MCP tools over SSH and create a
            read-only scoped grant for the areas you pick. You can turn on Write
            or Schedule, or revoke it, under External MCP agents.
          </p>
        ) : remoteSource?.kind === "remote" ? (
          <p
            className="personnel-studio__section-note"
            data-testid="add-agent-remote-mcp-note"
          >
            Chat connects over the saved Hermes Desktop URL. To give this agent
            vault tools, pair it under External MCP agents through a tunnel to
            the Invite door.
          </p>
        ) : null}

        {sharedWith.length > 0 ? (
          <p
            className="agent-card__warn"
            role="alert"
            data-testid="add-agent-shared-warning"
          >
            <AlertTriangle size={13} aria-hidden /> Also used by{" "}
            {namesOf(sharedWith)}. Memory, skills and knowledge are shared
            between those vaults and this one.
          </p>
        ) : null}

        <div className="add-agent-dialog__section">
          <span className="agent-card__label">Area access</span>
          <div className="agent-card__chips">
            <button
              type="button"
              className={
                selectedDomains.length === 0
                  ? "agent-chip agent-chip--on"
                  : "agent-chip"
              }
              aria-pressed={selectedDomains.length === 0}
              data-testid="add-agent-chip-all"
              disabled={busy}
              onClick={() => toggleArea("")}
            >
              All areas
            </button>
            {areas.map((area) => (
              <button
                key={area.slug}
                type="button"
                className={
                  selectedDomains.includes(area.slug)
                    ? "agent-chip agent-chip--on"
                    : "agent-chip"
                }
                aria-pressed={selectedDomains.includes(area.slug)}
                data-testid={`add-agent-chip-${area.slug}`}
                disabled={busy}
                onClick={() => toggleArea(area.slug)}
              >
                {area.meta.name}
              </button>
            ))}
          </div>
        </div>

        <div className="add-agent-dialog__section">
          <span className="agent-card__label">Set as default in</span>
          <div className="agent-card__chips">
            {accessibleAreas.length === 0 ? (
              <span className="agent-card__meta">No areas available yet.</span>
            ) : (
              accessibleAreas.map((area) => (
                <button
                  key={area.slug}
                  type="button"
                  className={
                    defaultFor.includes(area.slug)
                      ? "agent-chip agent-chip--on"
                      : "agent-chip"
                  }
                  aria-pressed={defaultFor.includes(area.slug)}
                  data-testid={`add-agent-default-${area.slug}`}
                  disabled={busy}
                  onClick={() => toggleDefaultArea(area.slug)}
                >
                  {area.meta.name}
                </button>
              ))
            )}
          </div>
        </div>

        <div className="confirm-dialog__actions">
          <Button
            variant="outline"
            autoFocus
            data-testid="add-agent-cancel"
            disabled={busy}
            onClick={onCancel}
          >
            Cancel
          </Button>
          <Button
            variant="primary"
            data-testid="add-agent-confirm"
            disabled={busy}
            onClick={handleConfirm}
          >
            {busy ? "Adding…" : isExisting ? "Add to vault" : "Create agent"}
          </Button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/**
 * KAR-70: an invite code, shown once at the mint that produced it. Only the id
 * and the expiry survive that panel — the vault keeps a hash, so the code cannot
 * be recovered afterwards.
 */
type MintedInvite = { id: string; code: string; expiresAt: string };

/** An invite still waiting to be used. Never carries its code. */
type UnusedInvite = { id: string; expiresAt: string };

/** The Hermes profiles this vault holds, from the binding and the live list. */
function profileNamesOf(
  state: VaultAgentsState | null,
  agents: AgentEntry[],
): Set<string> {
  const names = new Set<string>();
  const binding = state?.binding;
  for (const profile of binding?.hermesProfiles ?? []) names.add(profile);
  if (binding?.hermesProfile) names.add(binding.hermesProfile);
  // The live roster is the second witness: a binding that has not been re-read
  // yet must not offer a profile that is already on a card.
  for (const agent of agents) {
    if (agent.id.startsWith("hermes:")) {
      names.add(agent.id.slice("hermes:".length));
    }
  }
  return names;
}

/** The vaults a Hermes profile shares its memory with, never including this one. */
function sharedProfilesOf(
  agent: AgentEntry,
  discovered: VaultAgentProfile[] | null,
  state: VaultAgentsState | null,
): { vaultId: string; vaultName: string }[] {
  if (!agent.id.startsWith("hermes:") || !discovered) return [];
  const profile = agent.id.slice("hermes:".length);
  const found = discovered.find((row) => row.name === profile);
  if (!found) return [];
  return otherVaults(found.usedBy, state?.vaultId ?? null);
}

/** The vaults other than this one, so a warning never names the open vault. */
function otherVaults(
  usedBy: VaultAgentProfile["usedBy"],
  currentVaultId: string | null,
): VaultAgentProfile["usedBy"] {
  if (!currentVaultId) return usedBy;
  return usedBy.filter((vault) => vault.vaultId !== currentVaultId);
}

/** "Beta", "Beta and Gamma", "Beta, Gamma and Delta". */
function namesOf(usedBy: VaultAgentProfile["usedBy"]): string {
  const names = usedBy.map((vault) => vault.vaultName);
  if (names.length === 0) return "no other vault";
  if (names.length === 1) return names[0]!;
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** `night-coder` → `Night Coder`, so a profile id reads as a name. */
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

/** Bare profile slug for either `"coder"` or `"remote:homelab:coder"`. */
function bareProfileOf(ref: string): string {
  if (!ref.startsWith("remote:")) return ref;
  const rest = ref.slice("remote:".length);
  const sep = rest.indexOf(":");
  return sep > 0 ? rest.slice(sep + 1) : ref;
}

/** Readable label for notices and dialogs (`"coder on homelab"` for remote refs). */
function labelOfProfileRef(ref: string): string {
  if (!ref.startsWith("remote:")) return ref;
  const rest = ref.slice("remote:".length);
  const sep = rest.indexOf(":");
  if (sep <= 0) return ref;
  return `${rest.slice(sep + 1)} (${rest.slice(0, sep)})`;
}

function statusLabelOf(status: ConnectedAgent["status"]): string {
  if (status === "active") return "Active";
  if (status === "pending") return "Pending";
  if (status === "rejected") return "Rejected";
  return "Revoked";
}

function statusClassOf(status: ConnectedAgent["status"]): string {
  if (status === "active") return "agent-card__status agent-card__status--active";
  if (status === "pending") return "agent-card__status agent-card__status--pending";
  if (status === "rejected" || status === "revoked") {
    return "agent-card__status agent-card__status--off";
  }
  return "agent-card__status";
}

/** A vault-agents answer, as opposed to a stub's `ok(null)`-shaped reply. */
function isVaultAgentsState(value: unknown): value is VaultAgentsState {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<VaultAgentsState>;
  return Boolean(
    candidate.binding &&
      typeof candidate.binding === "object" &&
      Array.isArray(candidate.installedProfiles),
  );
}

/** Every failure this page reports is a sentence, whatever came back. */
function sentenceFor(err: unknown): string {
  if (typeof err === "string" && err.trim()) {
    const text = err.trim();
    return /[.!?]$/.test(text) ? text : `${text}.`;
  }
  if (err instanceof Error && err.message.trim()) {
    const text = err.message.trim();
    return /[.!?]$/.test(text) ? text : `${text}.`;
  }
  return "The agent could not be changed.";
}
