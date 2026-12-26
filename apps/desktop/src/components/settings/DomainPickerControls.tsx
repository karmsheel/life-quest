import { useId } from "react";
import { useTheme } from "@/components/theme/ThemeProvider";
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
  type DomainPickerChoice,
  type DomainPickerIndicator,
  type DomainPickerLocation,
  type DomainPickerMode,
  type ThemeChromeOverride,
} from "@/lib/themes/theme-file";
import { AreaIconsEditor } from "./AreaIconsEditor";

const ICON_MODE_INDICATORS: readonly DomainPickerIndicator[] = [
  "icons",
  "colored-icons",
];

/**
 * The area lens's mode, location, area marks, and icons, as one control.
 *
 * Settings → Appearance and the Theme Studio's Components section edit the same
 * `DomainPickerChoice` through this component. Uncontrolled, it reads the worn
 * chrome and writes the operator's `chromeOverride.domainPicker`. Controlled,
 * it paints the draft theme passed as `value` and hands each patch to
 * `onChange`.
 */
export interface DomainPickerControlsProps {
  /** Controlled mode: the choice to render (the draft's resolved picker). */
  value?: DomainPickerChoice;
  /** Controlled mode only: one pick, for the owner to merge into its draft. */
  onChange?: (patch: ThemeChromeOverride) => void;
  /** Prefix for every data-testid; defaults to the Settings ids. */
  testIdPrefix?: string;
}

export function DomainPickerControls({
  value,
  onChange,
  testIdPrefix = "settings-",
}: DomainPickerControlsProps = {}) {
  const { chrome, chromeOverride, setChromeOverride } = useTheme();
  const controlled = value !== undefined;
  const choice = value ?? chrome.domainPicker;
  const recipe = resolveDomainPicker(choice);
  const isIconsMode = recipe.labels === "icons";
  const location = resolveDomainPickerLocation(choice);
  const indicator = resolveDomainPickerIndicator(choice);
  const indicatorOptions = isIconsMode
    ? ICON_MODE_INDICATORS
    : DOMAIN_PICKER_INDICATORS;
  const activeIndicator: DomainPickerIndicator =
    isIconsMode && indicator !== "colored-icons" ? "icons" : indicator;
  const headingId = useId();
  const labelPrefix = useId();
  const yours = !controlled && chromeOverride.domainPicker !== undefined;

  const pick = (patch: ThemeChromeOverride) => {
    if (controlled) {
      onChange?.(patch);
      return;
    }
    setChromeOverride(patch);
  };

  const pickMode = (mode: DomainPickerMode) =>
    pick({ domainPicker: { mode } });

  const pickLocation = (next: DomainPickerLocation) =>
    pick({ domainPicker: { location: next } });

  const pickIndicator = (next: DomainPickerIndicator) =>
    pick({ domainPicker: { indicator: next } });

  const pickIcon = (slug: string, icon: AreaIconId | null) =>
    pick({ domainPicker: { areaIcons: { [slug]: icon } } });

  const resetIcons = () =>
    pick({ domainPicker: { areaIcons: null } });

  return (
    <section
      className="theme-layout"
      aria-labelledby={headingId}
      data-testid={`${testIdPrefix}domain-picker-panel`}
    >
      <div className="theme-layout__header">
        <div className="theme-layout__heading">
          <h3 className="theme-layout__title" id={headingId}>
            Area lens
          </h3>
          <p className="theme-layout__intro">
            {controlled ? (
              <>
                The area lens, as the file&rsquo;s <code>chrome.domainPicker</code>:
                choose one of the six modes, its location on the page, its area
                marks (colored dots, icons, or colored icons), and per-area
                icons. The studio paints the draft live.
              </>
            ) : (
              <>
                Choose how the area lens appears — Life mark, Named strip,
                Initials, Icons, Stack, or Dropdown — where it sits on the page,
                whether areas show colored dots, icons, or colored icons, and
                custom icons per area. A pick marked &ldquo;yours&rdquo;
                outranks the theme until <strong>Reset to theme</strong>{" "}
                (Layout, above).
              </>
            )}
          </p>
        </div>
      </div>

      <div className="theme-layout__rows">
        <div className="settings-card__row theme-layout__row">
          <div className="settings-card__copy">
            <div className="settings-card__label theme-layout__label">
              <span id={`${labelPrefix}-mode`}>Mode</span>
              {yours ? (
                <span
                  className="theme-layout__yours"
                  data-testid={`${testIdPrefix}domain-picker-yours`}
                  title="You picked the lens's shape; it overrides the theme's"
                >
                  <span className="theme-layout__yours-dot" aria-hidden="true" />
                  yours
                </span>
              ) : null}
            </div>
          </div>
          <div
            className="ui-segmented ui-segmented--sm theme-layout__control theme-layout__control--wrap"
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
                  aria-label={`Mode: ${DOMAIN_PICKER_MODE_LABELS[mode]}`}
                  className={`ui-segmented__option${active ? " is-active" : ""}`}
                  data-testid={`${testIdPrefix}domain-picker-mode-${mode}`}
                  onClick={() => pickMode(mode)}
                >
                  {DOMAIN_PICKER_MODE_LABELS[mode]}
                </button>
              );
            })}
          </div>
        </div>

        <div className="settings-card__row theme-layout__row">
          <div className="settings-card__copy">
            <div className="settings-card__label theme-layout__label">
              <span id={`${labelPrefix}-location`}>Location</span>
            </div>
          </div>
          <div
            className="ui-segmented ui-segmented--sm theme-layout__control theme-layout__control--wrap"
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
                  aria-label={`Location: ${DOMAIN_PICKER_LOCATION_LABELS[loc]}`}
                  className={`ui-segmented__option${active ? " is-active" : ""}`}
                  data-testid={`${testIdPrefix}domain-picker-location-${loc}`}
                  onClick={() => pickLocation(loc)}
                >
                  {DOMAIN_PICKER_LOCATION_LABELS[loc]}
                </button>
              );
            })}
          </div>
        </div>

        <div className="settings-card__row theme-layout__row">
          <div className="settings-card__copy">
            <div className="settings-card__label theme-layout__label">
              <span id={`${labelPrefix}-indicator`}>Area marks</span>
            </div>
          </div>
          <div
            className="ui-segmented ui-segmented--sm theme-layout__control theme-layout__control--wrap"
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
                  aria-label={`Area marks: ${DOMAIN_PICKER_INDICATOR_LABELS[opt]}`}
                  className={`ui-segmented__option${active ? " is-active" : ""}`}
                  data-testid={`${testIdPrefix}domain-picker-indicator-${opt}`}
                  onClick={() => pickIndicator(opt)}
                >
                  {DOMAIN_PICKER_INDICATOR_LABELS[opt]}
                </button>
              );
            })}
          </div>
        </div>

        <div className="settings-card__row">
          <AreaIconsEditor
            areaIcons={choice.areaIcons}
            coloredIcons={indicator === "colored-icons"}
            onPickIcon={pickIcon}
            onResetIcons={resetIcons}
            testIdPrefix={testIdPrefix}
          />
        </div>
      </div>

      <p className="theme-layout__note">
        {DOMAIN_PICKER_MODE_BLURBS[choice.mode]}{" "}
        {controlled
          ? "Picks paint the draft at once; only Save writes the file."
          : "A lens that outranks the theme is marked “yours” until Reset to theme."}
      </p>
    </section>
  );
}
