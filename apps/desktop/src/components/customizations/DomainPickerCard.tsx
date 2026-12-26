import { useId, useState } from "react";
import { ChevronDown, Compass } from "lucide-react";
import { useTheme } from "@/components/theme/ThemeProvider";
import { Toggle } from "@/components/ui/Toggle";
import { AreaIconsEditor } from "@/components/settings/AreaIconsEditor";
import {
  DOMAIN_PICKER_MODE_BLURBS,
  DOMAIN_PICKER_MODE_LABELS,
  DOMAIN_PICKER_MODES,
  type AreaIconId,
  type DomainPickerMode,
} from "@/lib/themes/theme-file";

/**
 * Area lens quick card on the Customizations page — sibling to WingSwitcherCard,
 * AgentPickerCard, and ReviewLayoutCard.
 *
 * The six major modes sit on the card face; Colored dots and per-area icon
 * settings expand behind one click.
 */
export function DomainPickerCard() {
  const { chrome, chromeOverride, setChromeOverride } = useTheme();
  const [open, setOpen] = useState(false);
  const detailsId = useId();
  const labelPrefix = useId();

  const choice = chrome.domainPicker;
  const showDots = Boolean(choice.showDots);
  const customIconCount = Object.keys(choice.areaIcons ?? {}).length;
  const yours = chromeOverride.domainPicker !== undefined;

  const pickMode = (mode: DomainPickerMode) =>
    setChromeOverride({ domainPicker: { mode } });

  const toggleDots = (next: boolean) =>
    setChromeOverride({ domainPicker: { showDots: next } });

  const pickIcon = (slug: string, icon: AreaIconId | null) =>
    setChromeOverride({ domainPicker: { areaIcons: { [slug]: icon } } });

  const resetIcons = () =>
    setChromeOverride({ domainPicker: { areaIcons: null } });

  const chips = [
    `mode ${DOMAIN_PICKER_MODE_LABELS[choice.mode].toLowerCase()}`,
    showDots ? "colored dots" : null,
    customIconCount > 0
      ? `${customIconCount} custom icon${customIconCount === 1 ? "" : "s"}`
      : null,
  ].filter((c): c is string => Boolean(c));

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
            {chips.map((chip) => (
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
            {DOMAIN_PICKER_MODES.map((mode) => {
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
          <div className="domain-picker-toggle-row">
            <div className="domain-picker-toggle-row__copy">
              <span className="theme-layout__label">Colored dots</span>
              <span className="area-icons-editor__hint">
                Show a colored dot in front of each area for a quick visual link.
              </span>
            </div>
            <Toggle
              checked={showDots}
              onChange={toggleDots}
              label="Show colored dots for areas"
              testId="customizations-domain-picker-dots"
            />
          </div>

          <AreaIconsEditor
            areaIcons={choice.areaIcons}
            showDots={showDots}
            onPickIcon={pickIcon}
            onResetIcons={resetIcons}
            testIdPrefix="customizations-"
          />
        </div>
      ) : null}
    </article>
  );
}
