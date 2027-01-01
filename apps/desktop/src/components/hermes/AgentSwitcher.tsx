import { useEffect, useRef, useState } from "react";
import { ChevronDown, Plus } from "lucide-react";
import { AgentMark } from "@/components/ui/AgentMark";
import { useOptionalTheme } from "@/components/theme/ThemeProvider";
import {
  DEFAULT_AGENT_PICKER,
  resolveAgentPicker,
  type AgentPickerChoiceMode,
  type AgentPickerRecipe,
} from "../../../shared/agent-picker.ts";
import { useOptionalAgents } from "@/state/AgentsProvider";
import { useOptionalCompanion } from "@/state/CompanionProvider";

/**
 * Which agent answers next, drawn from the picker's resolved recipe.
 *
 * The picker's *shape* is not this component's business. It is four closed axes
 * — a roster, labels, a ring and a mark size — and the app ships four named
 * modes over them (`shared/agent-picker.ts`): `one-mark` (the default: one disc
 * and a chevron, roster behind a menu), `named-chip` (the same trigger with the
 * answering agent's name beside it), `quiet-stack` (both discs inline in the
 * composer, no capsule) and `side-rail` (a slim strip on the dock's outer edge,
 * the composer left clean). A theme can also ship a `custom` combination of the
 * axes. This file only turns the resolved recipe into markup and `data-*`
 * attributes; the stylesheet owns the pixels, which is what lets a new mode be
 * a data change plus one CSS block rather than another component.
 *
 * Three rosters, one control (two of which `ChatPanel` places):
 *
 *  - `menu` — a trigger in the composer's gutter opens a roster of names and
 *    blurbs. It costs a click, which is why the quiet modes choose it.
 *  - `inline` — one quiet option per agent in the composer's leading cluster,
 *    so switching is one click. `ChatPanel` owns *where* this mounts (it reads
 *    the same hook below); this component owns what it looks like.
 *  - `rail` — one quiet option per agent stacked down a vertical strip that
 *    `ChatPanel` mounts on the dock's outer edge, outside the composer.
 *
 * A switch is not a boot: the ring moves on the click and the target wears the
 * quiet pending mark until its ensure answers. Neither roster, nor the rest of
 * the app, is taken away for that — an agent is a service the studio talks to,
 * not a page it navigates to, so changing one must not read as a reconnection.
 * The one exception is the very first connect: until a companion has answered at
 * all, the agents other than the active one are disabled, because there is no
 * studio yet to switch inside.
 */

/**
 * The recipe the dock actually draws, and the mode name it came from.
 *
 * The four axes cannot tell `one-mark` from a hand-written copy of its own axes,
 * so the root reports both: the rigs and the Studio need to prove *which choice*
 * a theme made, not only what it resolved to.
 */
export type ResolvedAgentPicker = {
  mode: AgentPickerChoiceMode;
  recipe: AgentPickerRecipe;
};

/**
 * Read the picker's recipe from the worn theme.
 *
 * `useOptionalTheme` rather than `useTheme` because the dock is also mounted on
 * its own by the E2E harness pages: the real `ChatPanel`, the real stylesheet,
 * no shell around it. The picker belongs to the panel, so it has to draw there
 * too, and with no provider the honest fallback is the shipped default — the
 * same `one-mark` a fresh profile wears. The only place that decides what a
 * mode means is `resolveAgentPicker`; this hook just gets it the choice.
 */
export function useAgentPicker(): ResolvedAgentPicker {
  const choice = useOptionalTheme()?.chrome.agentPicker ?? DEFAULT_AGENT_PICKER;
  return { mode: choice.mode, recipe: resolveAgentPicker(choice) };
}

/**
 * One agent's mark, in the disc that clips it.
 *
 * The disc is not decoration: the portraits are drawn full-bleed and Pi is
 * scaled past its box, so the circle is what keeps both inside the ring (see
 * the stylesheet's mark rules). `AgentMark` still owns the artwork, the
 * light/dark treatment and the initial-only fallback.
 *
 * `avatarUrl` is the picture this row already carries — Hermes Desktop's own
 * face for that profile, as the agent list read it. Two Hermes agents are two
 * rows, and a row that showed only a letter would be a row the operator cannot
 * recognise at a glance.
 */
function AgentPickerMark({
  id,
  name,
  icon,
  avatarUrl,
}: {
  id: string;
  name: string;
  /**
   * The mark's own modifier. It is the row's ICON, not its id: an id that names
   * a profile (`hermes:coder`) is not a class the stylesheet has, and every
   * Hermes agent wears the same hermes disc.
   */
  icon: string;
  avatarUrl: string | null;
}) {
  return (
    <span className="agent-switcher__disc" aria-hidden>
      <AgentMark
        id={id}
        name={name}
        className={`agent-switcher__mark agent-switcher__mark--${icon}`}
        initialClassName="agent-switcher__initial"
        fallbackAvatarUrl={avatarUrl}
      />
    </span>
  );
}

export function AgentSwitcher() {
  const agents = useOptionalAgents();
  const companion = useOptionalCompanion();
  const { mode, recipe } = useAgentPicker();
  const [menuOpen, setMenuOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const visibleAgents = agents?.visibleAgents ?? [];
  const harness = companion?.harness ?? null;
  const activeAgentId = companion?.activeAgentId ?? null;
  const switchHarness = companion?.switchHarness;
  const switching = companion?.switching ?? null;
  const ensuring = companion?.ensuring ?? false;

  // The dock's own menu idiom (see ComposerModelControls): Escape and a click
  // outside close it, and Escape hands focus back to the trigger so a keyboard
  // operator is not dropped at the top of the dock when the row unmounts. The
  // listeners live only while the menu is open — a closed picker must not keep
  // a document listener alive in a dock that is always on screen.
  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setMenuOpen(false);
      triggerRef.current?.focus();
    };
    const onDown = (event: MouseEvent) => {
      if (rootRef.current?.contains(event.target as Node)) return;
      setMenuOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onDown);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onDown);
    };
  }, [menuOpen]);

  // A harness page mounts the dock with neither provider: nothing to switch.
  // The same is true before the agent list arrives on a real launch.
  if (!companion || !switchHarness || visibleAgents.length === 0) return null;

  /**
   * The row that is answering now.
   *
   * Two signals, and both are needed: the list's own `active` flag (main's view,
   * which settles after a re-read) and the exact choice this provider is on
   * (which moves on the click, before any read comes back). The choice wins for
   * a named agent, so switching from `hermes:brook` to `hermes:coder` moves the
   * ring in the same commit even though both rows are "hermes".
   */
  const isActive = (agent: (typeof visibleAgents)[number]) =>
    agent.active || agent.id === (activeAgentId ?? harness);
  /* The trigger's own agent: the one answering, or — on a list that has not
     settled its active flag yet — the first offered agent. The trigger must
     always be able to name *someone*, because it is the only way into the
     roster when the roster is a menu. */
  const activeAgent = visibleAgents.find(isActive) ?? visibleAgents[0];

  const pendingFor = (id: string) => switching === id;
  /** Title and accessible name: the agent, what it is for, or what it is doing. */
  const agentTitle = (agent: (typeof visibleAgents)[number]) =>
    pendingFor(agent.id)
      ? `${agent.name} — coming up`
      : `${agent.name} — ${agent.blurb}`;

  /**
   * One row's mark: which picture, and which disc it is clipped by.
   *
   * Written once because all four rosters draw the same thing, and the picture
   * has to be the row's own — a vault with two Hermes agents shows two faces
   * here, read from Hermes Desktop by the agent list rather than fetched again.
   */
  const markFor = (agent: (typeof visibleAgents)[number]) => (
    <AgentPickerMark
      id={agent.id}
      name={agent.name}
      icon={agent.icon}
      avatarUrl={agent.avatarDataUrl ?? null}
    />
  );

  const attributes = {
    "data-mode": mode,
    "data-roster": recipe.roster,
    "data-labels": recipe.labels,
    "data-ring": recipe.ring,
    "data-size": recipe.size,
    "data-testid": "agent-picker",
  } as const;

  if (recipe.roster === "inline") {
    return (
      <div
        ref={rootRef}
        className="agent-switcher"
        role="radiogroup"
        aria-label="Agent"
        {...attributes}
      >
        {visibleAgents.map((agent) => {
          const id = agent.id;
          const active = isActive(agent);
          const pending = pendingFor(agent.id);
          /* `labels: "agent"` names only the one who answers — the point of the
             axis is that the roster says who is speaking without naming the
             alternative; `"all"` names every row. `"none"` is the quiet stack
             the shipped preset wears. */
          const named =
            recipe.labels === "all" || (recipe.labels === "agent" && active);
          return (
            <button
              key={agent.id}
              type="button"
              role="radio"
              aria-checked={active}
              aria-label={agentTitle(agent)}
              aria-busy={pending || undefined}
              title={agentTitle(agent)}
              data-agent={agent.id}
              data-pending={pending ? "true" : undefined}
              data-testid={`agent-picker-option-${agent.id}`}
              className="agent-switcher__option"
              // Only the first connect disables a choice: a switch is the app
              // working, and a control that goes dead under the pointer is the
              // jitter this surface exists to avoid.
              disabled={ensuring && !active}
              onClick={() => {
                if (!active) void switchHarness(id);
              }}
            >
              {markFor(agent)}
              {named ? (
                <span className="agent-switcher__name">{agent.name}</span>
              ) : null}
            </button>
          );
        })}
      </div>
    );
  }

  if (recipe.roster === "rail" || recipe.roster === "floating-rail") {
    const floating = recipe.roster === "floating-rail";
    return (
      <div
        ref={rootRef}
        className={
          floating
            ? "agent-switcher agent-switcher--rail agent-switcher--floating"
            : "agent-switcher agent-switcher--rail"
        }
        role="radiogroup"
        aria-label="Agent"
        {...attributes}
      >
        <div className="agent-switcher__rail-list">
          {visibleAgents.map((agent) => {
            const id = agent.id;
            const active = isActive(agent);
            const pending = pendingFor(agent.id);
            /* The same `labels` rule as the inline roster: `agent` names only
               the one who answers, `all` names every option, `none` — the
               shipped preset — keeps the strip to marks. */
            const named =
              recipe.labels === "all" || (recipe.labels === "agent" && active);
            return (
              <button
                key={agent.id}
                type="button"
                role="radio"
                aria-checked={active}
                aria-label={agentTitle(agent)}
                aria-busy={pending || undefined}
                title={agentTitle(agent)}
                data-agent={agent.id}
                data-pending={pending ? "true" : undefined}
                data-testid={`agent-picker-option-${agent.id}`}
                className="agent-switcher__option"
                // Only the first connect disables a choice: a switch is the app
                // working, and a control that goes dead under the pointer is the
                // jitter this surface exists to avoid.
                disabled={ensuring && !active}
                onClick={() => {
                  if (!active) void switchHarness(id);
                }}
              >
                {markFor(agent)}
                {named ? (
                  <span className="agent-switcher__name">{agent.name}</span>
                ) : null}
              </button>
            );
          })}
        </div>
        {/*
          The manage door, at the foot of the strip: one click to /settings's
          Hermes tab. A plain button that sets the hash, never a router Link —
          the dock is also mounted by router-less E2E harness pages, where a
          Link would throw.
        */}
        <button
          type="button"
          className="agent-switcher__rail-add"
          data-testid="agent-rail-manage"
          aria-label="Manage agents"
          title="Manage agents"
          onClick={() => {
            window.location.hash = "#/settings?tab=hermes";
          }}
        >
          <Plus size={15} aria-hidden />
        </button>
      </div>
    );
  }

  const activePending = pendingFor(activeAgent.id);
  return (
    <div ref={rootRef} className="agent-switcher" {...attributes}>
      <button
        ref={triggerRef}
        type="button"
        className="agent-switcher__trigger"
        data-testid="agent-picker-trigger"
        data-agent={activeAgent.id}
        data-pending={activePending ? "true" : undefined}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        aria-busy={activePending || undefined}
        aria-label={agentTitle(activeAgent)}
        title={agentTitle(activeAgent)}
        disabled={ensuring && !isActive(activeAgent)}
        onClick={() => setMenuOpen((open) => !open)}
      >
        {markFor(activeAgent)}
        {recipe.labels !== "none" ? (
          <span className="agent-switcher__name">{activeAgent.name}</span>
        ) : null}
        <ChevronDown className="agent-switcher__chevron" size={13} aria-hidden />
      </button>

      {menuOpen ? (
        <div
          className="agent-switcher__menu"
          role="menu"
          aria-label="Choose an agent"
          data-testid="agent-picker-menu"
        >
          {visibleAgents.map((agent) => {
            const id = agent.id;
            const active = isActive(agent);
            const pending = pendingFor(agent.id);
            return (
              <button
                key={agent.id}
                type="button"
                role="menuitemradio"
                aria-checked={active}
                aria-label={agentTitle(agent)}
                title={agentTitle(agent)}
                data-agent={agent.id}
                data-pending={pending ? "true" : undefined}
                data-testid={`agent-picker-option-${agent.id}`}
                className="agent-switcher__option"
                disabled={ensuring && !active}
                onClick={() => {
                  // Clicking the agent already answering is a dismissal, not a
                  // switch: nothing to send to the companion, the menu just
                  // closes.
                  setMenuOpen(false);
                  if (!active) void switchHarness(id);
                }}
              >
                {markFor(agent)}
                {/* The menu always names the agent and says what it is for:
                    from a menu, the rows *are* the roster, so a mark alone
                    would be a guess rather than a choice. */}
                <span className="agent-switcher__option-copy">
                  <span className="agent-switcher__name">{agent.name}</span>
                  <span className="agent-switcher__blurb">{agent.blurb}</span>
                </span>
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
