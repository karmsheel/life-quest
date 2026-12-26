import { useId } from "react";
import { useTheme } from "@/components/theme/ThemeProvider";
import { Toggle } from "@/components/ui/Toggle";
import {
  DOMAIN_PICKER_MODE_BLURBS,
  DOMAIN_PICKER_MODE_LABELS,
  DOMAIN_PICKER_MODES,
  type AreaIconId,
  type DomainPickerChoice,
  type DomainPickerMode,
  type ThemeChromeOverride,
} from "@/lib/themes/theme-file";
import { AreaIconsEditor } from "./AreaIconsEditor";

/**
 * The area lens's mode and options, as one control.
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
  const showDots = Boolean(choice.showDots);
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

  const toggleDots = (next: boolean) =>
    pick({ domainPicker: { showDots: next } });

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
                choose one of the six modes, toggle colored dots, and pick icons
                for each area. The studio paints the draft live.
              </>
            ) : (
              <>
                Choose how the area lens appears — Life mark, Named strip,
                Initials, Icons, a bottom-left Stack, or a top-left Dropdown —
                plus optional colored dots and custom area icons. A pick marked
                &ldquo;yours&rdquo; outranks the theme until{" "}
                <strong>Reset to theme</strong> (Layout, above).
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
              <span>Colored dots</span>
            </div>
            <p className="settings-card__desc">
              Show a colored dot in front of each area as a visual link.
            </p>
          </div>
          <Toggle
            checked={showDots}
            onChange={toggleDots}
            label="Show colored dots for areas"
            testId={`${testIdPrefix}domain-picker-dots`}
          />
        </div>

        <div className="settings-card__row">
          <AreaIconsEditor
            areaIcons={choice.areaIcons}
            showDots={showDots}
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
