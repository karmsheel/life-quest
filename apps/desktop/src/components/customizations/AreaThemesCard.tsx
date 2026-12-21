import { useMemo } from "react";
import { unlockedAreas } from "@lifequest/vault-core/pure";
import { useVault } from "@/state/VaultProvider";
import { useTheme } from "@/components/theme/ThemeProvider";

/**
 * Per-area theme assignments: lists every live area in the open vault and lets
 * the operator pick a theme (or keep Default) with a quick dropdown. Updates
 * automatically as areas are added, unlocked, renamed, or archived.
 */
export function AreaThemesCard() {
  const { snapshot } = useVault();
  const {
    themeFiles,
    activeAreaSlug,
    areaThemesForVault,
    setAreaTheme,
  } = useTheme();

  const liveAreas = useMemo(() => {
    if (!snapshot) return [];
    return unlockedAreas(snapshot.domains);
  }, [snapshot]);

  return (
    <section
      className="studio-panel customizations-area-themes"
      aria-labelledby="customizations-area-themes-heading"
      data-testid="customizations-area-themes"
    >
      <div className="studio-panel__head">
        <h2 id="customizations-area-themes-heading">Area themes</h2>
        <span className="studio-panel__count">{liveAreas.length}</span>
      </div>
      <p className="customizations-page__section-intro">
        Assign a theme to any area in your vault. When you switch to that area
        in the top lens, the studio automatically wears its layout, components,
        and palette.
      </p>

      {liveAreas.length === 0 ? (
        <p className="customizations-page__empty" data-testid="customizations-area-themes-empty">
          No areas unlocked yet. Unlock areas in Settings → Areas to assign
          per-area themes here.
        </p>
      ) : (
        <ul className="area-themes__list">
          {liveAreas.map((area) => {
            const assigned = areaThemesForVault[area.slug] ?? "";
            const isViewing = activeAreaSlug === area.slug;
            return (
              <li
                key={area.slug}
                className={`area-themes__row${isViewing ? " area-themes__row--viewing" : ""}`}
                data-testid={`area-theme-row-${area.slug}`}
              >
                <div className="area-themes__info">
                  <span className="area-themes__name">{area.meta.name}</span>
                  {isViewing ? (
                    <span className="customization-card__pill customization-card__pill--active">
                      Viewing
                    </span>
                  ) : null}
                </div>
                <select
                  className="area-themes__select"
                  aria-label={`Theme for ${area.meta.name}`}
                  data-testid={`area-theme-select-${area.slug}`}
                  value={assigned}
                  onChange={(event) =>
                    void setAreaTheme(
                      area.slug,
                      event.target.value === "" ? null : event.target.value,
                    )
                  }
                >
                  <option value="">Default</option>
                  {themeFiles.map(({ file, theme }) => (
                    <option key={file} value={file}>
                      {theme.label}
                    </option>
                  ))}
                </select>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
