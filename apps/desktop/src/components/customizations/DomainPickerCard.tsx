import { useId, useState } from "react";
import { ChevronDown, Compass } from "lucide-react";
import { useTheme } from "@/components/theme/ThemeProvider";
import {
  DOMAIN_PICKER_AXIS_LABELS,
  DOMAIN_PICKER_CHOICES,
  DOMAIN_PICKER_MODE_BLURBS,
  DOMAIN_PICKER_MODE_LABELS,
  resolveDomainPicker,
  type DomainPickerChoiceMode,
  type DomainPickerRecipe,
} from "@/lib/themes/theme-file";

type Axis = keyof DomainPickerRecipe;

const AXES: readonly Axis[] = ["arrangement", "mark", "labels", "chips"];

const AXIS_LABELS: Readonly<Record<Axis, string>> = {
  arrangement: "Arrangement",
  mark: "Mark",
  labels: "Labels",
  chips: "Chips",
};

function shapeOf(recipe: DomainPickerRecipe): string[] {
  return [
    `arrangement ${DOMAIN_PICKER_AXIS_LABELS.arrangement[recipe.arrangement]?.toLowerCase() ?? recipe.arrangement}`,
    `mark ${DOMAIN_PICKER_AXIS_LABELS.mark[recipe.mark]?.toLowerCase() ?? recipe.mark}`,
    `labels ${DOMAIN_PICKER_AXIS_LABELS.labels[recipe.labels]?.toLowerCase() ?? recipe.labels}`,
    `chips ${DOMAIN_PICKER_AXIS_LABELS.chips[recipe.chips]?.toLowerCase() ?? recipe.chips}`,
  ];
}

/**
 * Area lens quick card on the Customizations page — sibling to AgentPickerCard.
 * Mode row sits on the card face; the four finer axes expand behind one click.
 */
export function DomainPickerCard() {
  const { chrome, chromeOverride, setChromeOverride } = useTheme();
  const [open, setOpen] = useState(false);
  const detailsId = useId();
  const labelPrefix = useId();

  const choice = chrome.domainPicker;
  const recipe = resolveDomainPicker(choice);
  const yours = chromeOverride.domainPicker !== undefined;

  const pickMode = (mode: DomainPickerChoiceMode) =>
    setChromeOverride({
      domainPicker: mode === "custom" ? { mode, recipe } : { mode },
    });

  const pickAxis = (axis: Axis, value: string) =>
    setChromeOverride({
      domainPicker: {
        recipe: { [axis]: value } as Partial<DomainPickerRecipe>,
      },
    });

  return (
    <article
      className="component-card"
      data-open={open ? "true" : "false"}
      data-testid="customizations-component-domain-picker"
    >
      <button
        type="button"
        className="component-card__toggle"
        aria-expanded={open}
        aria-controls={detailsId}
        data-testid="customizations-component-domain-picker-toggle"
        onClick={() => setOpen((current) => !current)}
      >
        <span className="component-card__icon" aria-hidden>
          <Compass size={17} />
        </span>
        <span className="component-card__heading">
          <span className="component-card__title">Area lens</span>
          <span className="component-card__summary">
            {DOMAIN_PICKER_MODE_LABELS[choice.mode]} —{" "}
            {DOMAIN_PICKER_MODE_BLURBS[choice.mode]}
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
        <div className="theme-layout__row">
          <span className="theme-layout__label" id={`${labelPrefix}-mode`}>
            Mode
            {yours ? (
              <span
                className="theme-material__override"
                data-testid="customizations-domain-picker-yours"
              >
                modified
              </span>
            ) : null}
          </span>
          <div
            className="ui-segmented ui-segmented--sm"
            role="radiogroup"
            aria-labelledby={`${labelPrefix}-mode`}
          >
            {DOMAIN_PICKER_CHOICES.map((mode) => {
              const active = choice.mode === mode;
              return (
                <button
                  key={mode}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  className={`ui-segmented__option${active ? " is-active" : ""}`}
                  data-testid={`customizations-domain-picker-mode-${mode}`}
                  onClick={() => pickMode(mode)}
                >
                  {DOMAIN_PICKER_MODE_LABELS[mode]}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {open ? (
        <div
          className="component-card__details"
          id={detailsId}
          data-testid="customizations-component-domain-picker-details"
        >
          {AXES.map((axis) => {
            const options = Object.entries(DOMAIN_PICKER_AXIS_LABELS[axis]);
            const rowId = `${labelPrefix}-${axis}`;
            return (
              <div className="theme-layout__row" key={axis}>
                <span className="theme-layout__label" id={rowId}>
                  {AXIS_LABELS[axis]}
                </span>
                <div
                  className="ui-segmented ui-segmented--sm"
                  role="radiogroup"
                  aria-labelledby={rowId}
                >
                  {options.map(([value, label]) => {
                    const active = recipe[axis] === value;
                    return (
                      <button
                        key={value}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        className={`ui-segmented__option${active ? " is-active" : ""}`}
                        data-testid={`customizations-domain-picker-${axis}-${value}`}
                        onClick={() => pickAxis(axis, value)}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      ) : null}
    </article>
  );
}
