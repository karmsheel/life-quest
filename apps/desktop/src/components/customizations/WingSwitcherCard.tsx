import { useId, useState } from "react";
import { ChevronDown, Columns3 } from "lucide-react";
import { useTheme } from "@/components/theme/ThemeProvider";
import {
  WING_PLACES,
  WING_PLACE_LABELS,
  WING_VARIANTS,
  WING_VARIANT_BLURBS,
  WING_VARIANT_LABELS,
  type WingSwitcherPlace,
  type WingSwitcherVariant,
} from "@/lib/themes/theme-file";

/**
 * Wing switcher quick card on the Customizations page — sibling to Area lens,
 * Agent picker, and Review layout. The variant row (Labels / Initials / Icons)
 * sits on the card face for one-click switching; placement expands behind one
 * click. Picks write the operator's `chromeOverride.wingSwitcher`, the same
 * store Settings → Appearance's Layout rows write.
 */
export function WingSwitcherCard() {
  const { chrome, chromeOverride, setChromeOverride } = useTheme();
  const [open, setOpen] = useState(false);
  const detailsId = useId();
  const labelPrefix = useId();

  const { variant, place } = chrome.wingSwitcher;
  const yours = chromeOverride.wingSwitcher !== undefined;

  const pickVariant = (next: WingSwitcherVariant) =>
    setChromeOverride({ wingSwitcher: { variant: next } });

  const pickPlace = (next: WingSwitcherPlace) =>
    setChromeOverride({ wingSwitcher: { place: next } });

  return (
    <article
      className="component-card"
      data-open={open ? "true" : "false"}
      data-testid="customizations-component-wing-switcher"
    >
      <button
        type="button"
        className="component-card__toggle"
        aria-expanded={open}
        aria-controls={detailsId}
        data-testid="customizations-component-wing-switcher-toggle"
        onClick={() => setOpen((current) => !current)}
      >
        <span className="component-card__icon" aria-hidden>
          <Columns3 size={17} />
        </span>
        <span className="component-card__heading">
          <span className="component-card__title">Wing switcher</span>
          <span className="component-card__summary">
            {WING_VARIANT_LABELS[variant]} — {WING_VARIANT_BLURBS[variant]}
          </span>
          <span className="component-card__chips">
            <span className="customization-chip">
              style {WING_VARIANT_LABELS[variant].toLowerCase()}
            </span>
            <span className="customization-chip">
              place {WING_PLACE_LABELS[place].toLowerCase()}
            </span>
          </span>
        </span>
        <ChevronDown className="component-card__chevron" size={16} aria-hidden />
      </button>

      <div className="component-card__face">
        <div className="theme-layout__row">
          <span className="theme-layout__label" id={`${labelPrefix}-variant`}>
            Mode
            {yours ? (
              <span
                className="theme-material__override"
                data-testid="customizations-wing-switcher-modified"
              >
                modified
              </span>
            ) : null}
          </span>
          <div
            className="ui-segmented ui-segmented--sm"
            role="radiogroup"
            aria-labelledby={`${labelPrefix}-variant`}
          >
            {WING_VARIANTS.map((mode) => {
              const active = variant === mode;
              return (
                <button
                  key={mode}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  className={`ui-segmented__option${active ? " is-active" : ""}`}
                  data-testid={`customizations-wing-switcher-variant-${mode}`}
                  onClick={() => pickVariant(mode)}
                >
                  {WING_VARIANT_LABELS[mode]}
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
          data-testid="customizations-component-wing-switcher-details"
        >
          <div className="theme-layout__row">
            <span className="theme-layout__label" id={`${labelPrefix}-place`}>
              Placement
            </span>
            <div
              className="ui-segmented ui-segmented--sm"
              role="radiogroup"
              aria-labelledby={`${labelPrefix}-place`}
            >
              {WING_PLACES.map((nextPlace) => {
                const active = place === nextPlace;
                return (
                  <button
                    key={nextPlace}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    className={`ui-segmented__option${active ? " is-active" : ""}`}
                    data-testid={`customizations-wing-switcher-place-${nextPlace}`}
                    onClick={() => pickPlace(nextPlace)}
                  >
                    {WING_PLACE_LABELS[nextPlace]}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      ) : null}
    </article>
  );
}
