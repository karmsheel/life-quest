import { useId, useState } from "react";
import { ChevronDown, Compass } from "lucide-react";
import { useTheme } from "@/components/theme/ThemeProvider";
import { AreaIconsEditor } from "@/components/settings/AreaIconsEditor";
import {
  DOMAIN_PICKER_INDICATOR_LABELS,
  DOMAIN_PICKER_INDICATORS,
  DOMAIN_PICKER_LOCATION_LABELS,
  DOMAIN_PICKER_LOCATIONS,
  DOMAIN_PICKER_MODE_BLURBS,
  DOMAIN_PICKER_MODE_LABELS,
  DOMAIN_PICKER_MODES,
  resolveDomainPicker,
  resolveDomainPickerIndicator,
  resolveDomainPickerLocation,
  type AreaIconId,
  type DomainPickerIndicator,
  type DomainPickerLocation,
  type DomainPickerMode,
} from "@/lib/themes/theme-file";

const ICON_MODE_INDICATORS: readonly DomainPickerIndicator[] = [
  "icons",
  "colored-icons",
];

/**
 * Area lens quick card on the Customizations page — sibling to WingSwitcherCard,
 * AgentPickerCard, and ReviewLayoutCard.
 *
 * The six major modes sit on the card face; Location, Area marks (mutually
 * exclusive: None / Colored dots / Icons / Colored icons), and per-area icon
 * settings expand behind one click.
 */
export function DomainPickerCard() {
  const { chrome, chromeOverride, setChromeOverride } = useTheme();
  const [open, setOpen] = useState(false);
  const detailsId = useId();
  const labelPrefix = useId();

  const choice = chrome.domainPicker;
  const recipe = resolveDomainPicker(choice);
  const isIconsMode = recipe.labels === "icons";
  const location = resolveDomainPickerLocation(choice);
  const indicator = resolveDomainPickerIndicator(choice);
  const indicatorOptions = isIconsMode
    ? ICON_MODE_INDICATORS
    : DOMAIN_PICKER_INDICATORS;
  const activeIndicator: DomainPickerIndicator =
    isIconsMode && indicator !== "colored-icons" ? "icons" : indicator;
  const customIconCount = Object.keys(choice.areaIcons ?? {}).length;
  const yours = chromeOverride.domainPicker !== undefined;

  const pickMode = (mode: DomainPickerMode) =>
    setChromeOverride({ domainPicker: { mode } });

  const pickLocation = (next: DomainPickerLocation) =>
    setChromeOverride({ domainPicker: { location: next } });

  const pickIndicator = (next: DomainPickerIndicator) =>
    setChromeOverride({ domainPicker: { indicator: next } });

  const pickIcon = (slug: string, icon: AreaIconId | null) =>
    setChromeOverride({ domainPicker: { areaIcons: { [slug]: icon } } });

  const resetIcons = () =>
    setChromeOverride({ domainPicker: { areaIcons: null } });

  const chips = [
    `mode ${DOMAIN_PICKER_MODE_LABELS[choice.mode].toLowerCase()}`,
    DOMAIN_PICKER_LOCATION_LABELS[location].toLowerCase(),
    indicator !== "none" && !(isIconsMode && indicator === "icons")
      ? DOMAIN_PICKER_INDICATOR_LABELS[indicator].toLowerCase()
      : null,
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
          <div className="theme-layout__row">
            <span className="theme-layout__label" id={`${labelPrefix}-location`}>
              Location
            </span>
            <div
              className="ui-segmented ui-segmented--sm"
              role="radiogroup"
              aria-labelledby={`${labelPrefix}-location`}
            >
              {DOMAIN_PICKER_LOCATIONS.map((loc) => {
                const active = location === loc;
                return (
                  <button
                    key={loc}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    className={`ui-segmented__option${active ? " is-active" : ""}`}
                    data-testid={`customizations-domain-picker-location-${loc}`}
                    onClick={() => pickLocation(loc)}
                  >
                    {DOMAIN_PICKER_LOCATION_LABELS[loc]}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="theme-layout__row">
            <span className="theme-layout__label" id={`${labelPrefix}-indicator`}>
              Area marks
            </span>
            <div
              className="ui-segmented ui-segmented--sm"
              role="radiogroup"
              aria-labelledby={`${labelPrefix}-indicator`}
            >
              {indicatorOptions.map((opt) => {
                const active = activeIndicator === opt;
                return (
                  <button
                    key={opt}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    className={`ui-segmented__option${active ? " is-active" : ""}`}
                    data-testid={`customizations-domain-picker-indicator-${opt}`}
                    onClick={() => pickIndicator(opt)}
                  >
                    {DOMAIN_PICKER_INDICATOR_LABELS[opt]}
                  </button>
                );
              })}
            </div>
          </div>

          <AreaIconsEditor
            areaIcons={choice.areaIcons}
            coloredIcons={indicator === "colored-icons"}
            onPickIcon={pickIcon}
            onResetIcons={resetIcons}
            testIdPrefix="customizations-"
          />
        </div>
      ) : null}
    </article>
  );
}
