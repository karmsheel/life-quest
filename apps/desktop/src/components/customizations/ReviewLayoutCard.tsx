import { LayoutTemplate } from "lucide-react";
import { useTheme } from "@/components/theme/ThemeProvider";
import {
  REVIEW_LAYOUTS,
  REVIEW_LAYOUT_BLURBS,
  REVIEW_LAYOUT_LABELS,
} from "@/lib/themes/theme-file";

/**
 * Review layout quick card on the Customizations page — sibling to the Area
 * lens and Agent picker cards. It writes the operator's `reviewLayout` override,
 * the same store Settings → Appearance's Layout row writes, so the two stay in
 * step and a pick marks the active theme modified until saved or reset.
 */
export function ReviewLayoutCard() {
  const { chrome, chromeOverride, setChromeOverride } = useTheme();
  const choice = chrome.reviewLayout;
  const yours = chromeOverride.reviewLayout !== undefined;

  return (
    <article
      className="component-card component-card--review-layout"
      data-testid="customizations-component-review-layout"
    >
      <div className="component-card__toggle component-card__toggle--static">
        <span className="component-card__icon" aria-hidden>
          <LayoutTemplate size={17} />
        </span>
        <span className="component-card__heading">
          <span className="component-card__title">Review layout</span>
          <span className="component-card__summary">
            {REVIEW_LAYOUT_LABELS[choice]} — {REVIEW_LAYOUT_BLURBS[choice]}
          </span>
          <span className="component-card__chips">
            <span className="customization-chip">
              {choice === "split-ledger" ? "ledger" : "ribbon"}
            </span>
          </span>
        </span>
      </div>

      <div className="component-card__face">
        <div className="theme-layout__row">
          <span className="theme-layout__label">
            Layout
            {yours ? (
              <span
                className="theme-material__override"
                data-testid="customizations-review-layout-modified"
              >
                modified
              </span>
            ) : null}
          </span>
          <div
            className="ui-segmented ui-segmented--sm"
            role="radiogroup"
            aria-label="Review layout"
          >
            {REVIEW_LAYOUTS.map((mode) => {
              const active = choice === mode;
              return (
                <button
                  key={mode}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  className={`ui-segmented__option${active ? " is-active" : ""}`}
                  data-testid={`customizations-review-layout-${mode}`}
                  onClick={() => setChromeOverride({ reviewLayout: mode })}
                >
                  {REVIEW_LAYOUT_LABELS[mode]}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </article>
  );
}
