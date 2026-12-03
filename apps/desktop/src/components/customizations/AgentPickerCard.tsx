import { useId, useState } from "react";
import { ChevronDown, CircleUserRound } from "lucide-react";
import { useTheme } from "@/components/theme/ThemeProvider";
import {
  AgentPickerAxisRows,
  AgentPickerModeRow,
  agentPickerAxisPatch,
  agentPickerModePatch,
} from "@/components/settings/AgentPickerControls";
import {
  AGENT_PICKER_AXIS_LABELS,
  AGENT_PICKER_MODE_BLURBS,
  AGENT_PICKER_MODE_LABELS,
  resolveAgentPicker,
  type AgentPickerRecipe,
} from "@/lib/themes/theme-file";

/**
 * One component's quick card, on the Customizations page.
 *
 * The page's subject is the shell's data, and the agent picker is the first
 * component whose look is data rather than code. Settings → Appearance owns the
 * full panel for it; the studio inside a theme's Edit panel owns the file's
 * copy; this card is the page's own subset — the mode on the face, the four
 * axes behind a toggle — so an operator working here can change the picker's
 * shape without leaving the workshop, and open the finer axes only when they
 * want them.
 *
 * The card is a *toggle*, not a form that is always open: the head is one real
 * `button` with `aria-expanded` and `aria-controls`, so a keyboard operator and
 * a screen reader get the same open/closed state the chevron shows. The mode
 * row sits on the face because choosing between the three shipped modes (and
 * `custom`) is the one pick this card exists for; the axes — the "finer
 * details" — are one press away.
 *
 * Picks land in the *operator's* override (`chromeOverride.agentPicker`), the
 * same store Settings writes, and are marked "yours" there. That is deliberate:
 * the card is a shortcut into the appearance controls, not a second editor for
 * a theme file. A pick here changes what the window is wearing at once — the
 * dock beside the page is the preview — and outranks the kept theme until
 * **Reset to theme** in Settings → Appearance hands it back. Writing the page's
 * picks into the active file would rewrite something the operator asked to keep,
 * which is the one thing this page refuses to do silently.
 */

/** The resolved recipe as the same chips the file rows use. */
function shapeOf(recipe: AgentPickerRecipe): string[] {
  return [
    `roster ${AGENT_PICKER_AXIS_LABELS.roster[recipe.roster]?.toLowerCase() ?? recipe.roster}`,
    `labels ${AGENT_PICKER_AXIS_LABELS.labels[recipe.labels]?.toLowerCase() ?? recipe.labels}`,
    `ring ${AGENT_PICKER_AXIS_LABELS.ring[recipe.ring]?.toLowerCase() ?? recipe.ring}`,
    `size ${AGENT_PICKER_AXIS_LABELS.size[recipe.size]?.toLowerCase() ?? recipe.size}`,
  ];
}

export function AgentPickerCard() {
  const { chrome, chromeOverride, setChromeOverride } = useTheme();
  const [open, setOpen] = useState(false);
  const detailsId = useId();

  const choice = chrome.agentPicker;
  const recipe = resolveAgentPicker(choice);
  const yours = chromeOverride.agentPicker !== undefined;

  return (
    <article
      className="component-card"
      data-open={open ? "true" : "false"}
      data-testid="customizations-component-agent-picker"
    >
      <button
        type="button"
        className="component-card__toggle"
        aria-expanded={open}
        aria-controls={detailsId}
        data-testid="customizations-component-agent-picker-toggle"
        onClick={() => setOpen((current) => !current)}
      >
        <span className="component-card__icon" aria-hidden>
          <CircleUserRound size={17} />
        </span>
        <span className="component-card__heading">
          <span className="component-card__title">Agent picker</span>
          <span className="component-card__summary">
            {AGENT_PICKER_MODE_LABELS[choice.mode]} —{" "}
            {AGENT_PICKER_MODE_BLURBS[choice.mode]}
          </span>
          <span className="component-card__chips">
            {shapeOf(recipe).map((chip) => (
              <span className="customization-chip" key={chip}>
                {chip}
              </span>
            ))}
          </span>
        </span>
        <ChevronDown className="component-card__chevron" size={16} aria-hidden />
      </button>

      <div className="component-card__face">
        <AgentPickerModeRow
          choice={choice}
          onPick={(mode) => setChromeOverride(agentPickerModePatch(mode, recipe))}
          yours={yours}
          testIdPrefix="customizations-"
        />
      </div>

      {open ? (
        <div
          className="component-card__details"
          id={detailsId}
          data-testid="customizations-component-agent-picker-details"
        >
          <AgentPickerAxisRows
            recipe={recipe}
            onPick={(axis, value) =>
              setChromeOverride(agentPickerAxisPatch(axis, value))
            }
            testIdPrefix="customizations-"
          />
          <p className="theme-layout__note">
            These are the finer details: a mode is a preset, so an axis pick
            rides on top of it instead of flattening the mode. Picks here are
            yours — they outrank the theme and survive swapping it, and{" "}
            <strong>Reset to theme</strong> in Settings → Appearance hands the
            picker back with the rest of the chrome. Settings also keeps the
            full panel; the studio&rsquo;s Components section stamps the same
            choice into a theme file instead.
          </p>
        </div>
      ) : null}
    </article>
  );
}
