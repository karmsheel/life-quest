import { useId, useState } from "react";
import { ChevronDown, Image, LayoutGrid, SlidersHorizontal, Sparkles } from "lucide-react";
import { useTheme } from "@/components/theme/ThemeProvider";
import { LayoutControls } from "@/components/settings/LayoutControls";
import { MaterialControls } from "@/components/settings/MaterialControls";
import { SceneControls } from "@/components/settings/SceneControls";
import { BackgroundControls } from "@/components/settings/BackgroundControls";
import { CompositionControls } from "@/components/settings/CompositionControls";

type PartId = "layout" | "material" | "atmosphere" | "widgets";

/**
 * Design A's expandable part rows inside the hybrid Customizations page:
 * each layer shows a crisp one-line summary of what the studio is wearing plus
 * a Modified marker when overridden, and expands inline on click.
 */
export function CustomizePartsAccordion() {
  const {
    chrome,
    chromeOverride,
    material,
    materialOverride,
    scene,
    sceneOverride,
    composition,
    compositionOverride,
  } = useTheme();
  const [openPart, setOpenPart] = useState<PartId | null>(null);
  const idPrefix = useId();

  const toggle = (id: PartId) =>
    setOpenPart((current) => (current === id ? null : id));

  const layoutModified = Boolean(
    chromeOverride.wingSwitcher ||
      chromeOverride.domainSwitcher ||
      chromeOverride.navRail ||
      chromeOverride.chatDock ||
      chromeOverride.titlebar,
  );
  const materialModified = Object.keys(materialOverride).length > 0;
  const atmosphereModified = Object.keys(sceneOverride).length > 0;
  const widgetsModified = compositionOverride.enabled === false;

  const layoutSummary = [
    `${chrome.navRail.place} rail`,
    `chat ${chrome.chatDock.side}`,
    `lens ${chrome.domainSwitcher.place}`,
  ].join(" · ");

  const materialSummary = [
    `${material.radius} corners`,
    `${material.density} density`,
    `${material.motion} motion`,
  ].join(" · ");

  const atmosphereSummary = [
    scene.background.image ? "custom picture" : `${scene.background.preset} sky`,
    scene.frames.canvas === "none" ? "plain frame" : `${scene.frames.canvas} frame`,
  ].join(" · ");

  const widgetsSummary = composition
    ? `${composition.widgets.length} widget${composition.widgets.length === 1 ? "" : "s"} (${composition.layout})`
    : compositionOverride.enabled === false
      ? "Hidden by your override"
      : "None in this theme";

  const rows: {
    id: PartId;
    label: string;
    summary: string;
    modified: boolean;
    icon: typeof LayoutGrid;
  }[] = [
    {
      id: "layout",
      label: "Layout & chrome",
      summary: layoutSummary,
      modified: layoutModified,
      icon: LayoutGrid,
    },
    {
      id: "material",
      label: "Feel & motion",
      summary: materialSummary,
      modified: materialModified,
      icon: SlidersHorizontal,
    },
    {
      id: "atmosphere",
      label: "Atmosphere & wallpaper",
      summary: atmosphereSummary,
      modified: atmosphereModified,
      icon: Image,
    },
    {
      id: "widgets",
      label: "Theme widgets",
      summary: widgetsSummary,
      modified: widgetsModified,
      icon: Sparkles,
    },
  ];

  return (
    <section
      className="studio-panel customizations-parts"
      aria-labelledby="customizations-parts-heading"
      data-testid="customizations-parts"
    >
      <div className="studio-panel__head">
        <h2 id="customizations-parts-heading">Customize parts of this theme</h2>
      </div>
      <p className="customizations-page__section-intro">
        Adjust layout, feel, motion, or atmosphere directly. Changes apply live
        and mark the active theme as modified until you save or reset.
      </p>

      <div className="parts-accordion">
        {rows.map(({ id, label, summary, modified, icon: Icon }) => {
          const isOpen = openPart === id;
          const panelId = `${idPrefix}-${id}`;
          return (
            <div
              key={id}
              className="parts-accordion__item"
              data-open={isOpen ? "true" : "false"}
              data-testid={`customizations-part-${id}`}
            >
              <button
                type="button"
                className="parts-accordion__trigger"
                aria-expanded={isOpen}
                aria-controls={panelId}
                data-testid={`customizations-part-${id}-toggle`}
                onClick={() => toggle(id)}
              >
                <span className="parts-accordion__left">
                  <Icon size={15} aria-hidden className="parts-accordion__icon" />
                  <span className="parts-accordion__label">{label}</span>
                  {modified ? (
                    <span className="customization-card__pill customization-card__pill--modified">
                      Modified
                    </span>
                  ) : null}
                </span>
                <span className="parts-accordion__right">
                  <span className="parts-accordion__summary">{summary}</span>
                  <ChevronDown
                    size={15}
                    aria-hidden
                    className="parts-accordion__chevron"
                  />
                </span>
              </button>
              {isOpen ? (
                <div
                  id={panelId}
                  className="parts-accordion__body"
                  data-testid={`customizations-part-${id}-body`}
                >
                  {id === "layout" ? (
                    <LayoutControls testIdPrefix="customizations-" />
                  ) : null}
                  {id === "material" ? (
                    <MaterialControls testIdPrefix="customizations-" />
                  ) : null}
                  {id === "atmosphere" ? (
                    <div className="parts-accordion__stack">
                      <SceneControls testIdPrefix="customizations-" />
                      <BackgroundControls testIdPrefix="customizations-" />
                    </div>
                  ) : null}
                  {id === "widgets" ? (
                    <CompositionControls testIdPrefix="customizations-" />
                  ) : null}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    </section>
  );
}
