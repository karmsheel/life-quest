import { useMemo, useState } from "react";
import { RotateCcw } from "lucide-react";
import { unlockedAreas } from "@lifequest/vault-core/pure";
import {
  AREA_ICON_IDS,
  defaultAreaIconId,
  resolveAreaIconId,
  type AreaIconId,
} from "@/lib/themes/theme-file";
import {
  AREA_ICON_COMPONENTS,
  AREA_ICON_LABELS,
  areaDotColor,
} from "@/components/shell/area-icons";
import { useVault } from "@/state/VaultProvider";

export interface AreaIconsEditorProps {
  /** Current per-area icon overrides (slug → icon id). */
  areaIcons?: Readonly<Record<string, AreaIconId>>;
  /** Whether colored dots are enabled, mirrored in each area pill. */
  showDots?: boolean;
  /** Set one area's icon (or `null` to reset that area to default). */
  onPickIcon: (slug: string, icon: AreaIconId | null) => void;
  /** Clear every custom icon override back to defaults. */
  onResetIcons: () => void;
  /** Prefix for data-testid attributes. */
  testIdPrefix?: string;
}

/**
 * Per-area icon selector for the Area lens component settings.
 *
 * Shows LIFE plus every unlocked area in the active vault with its current
 * icon (default or user-chosen). Clicking any area expands a compact icon
 * catalog inline so the operator can swap icons without leaving the card.
 */
export function AreaIconsEditor({
  areaIcons,
  showDots = false,
  onPickIcon,
  onResetIcons,
  testIdPrefix = "",
}: AreaIconsEditorProps) {
  const { snapshot } = useVault();
  const [editingSlug, setEditingSlug] = useState<string | null>(null);

  const items = useMemo(() => {
    const unlocked = snapshot ? unlockedAreas(snapshot.domains) : [];
    return [
      { slug: "life", name: "LIFE", dotColor: null as string | null },
      ...unlocked.map((d) => ({
        slug: d.slug,
        name: d.meta.name,
        dotColor: areaDotColor(d),
      })),
    ];
  }, [snapshot]);

  const hasCustomIcons = Boolean(areaIcons && Object.keys(areaIcons).length > 0);
  const editingItem = editingSlug
    ? (items.find((item) => item.slug === editingSlug) ?? null)
    : null;

  return (
    <div
      className="area-icons-editor"
      data-testid={`${testIdPrefix}domain-picker-icons-editor`}
    >
      <div className="area-icons-editor__head">
        <div className="area-icons-editor__copy">
          <span className="theme-layout__label">Area icons</span>
          <span className="area-icons-editor__hint">
            Default icons are set for each area. Click an area to choose a different icon.
          </span>
        </div>
        {hasCustomIcons ? (
          <button
            type="button"
            className="area-icons-editor__reset"
            data-testid={`${testIdPrefix}domain-picker-icons-reset`}
            onClick={() => {
              onResetIcons();
              setEditingSlug(null);
            }}
          >
            <RotateCcw size={12} aria-hidden="true" />
            Reset icons
          </button>
        ) : null}
      </div>

      <div className="area-icons-editor__list">
        {items.map((item) => {
          const iconId = resolveAreaIconId(item.slug, areaIcons, item.name);
          const Icon = AREA_ICON_COMPONENTS[iconId];
          const isEditing = editingSlug === item.slug;
          const isCustom = Boolean(areaIcons?.[item.slug]);
          return (
            <button
              key={item.slug}
              type="button"
              className={`area-icons-editor__chip${isEditing ? " is-open" : ""}${isCustom ? " is-custom" : ""}`}
              aria-expanded={isEditing}
              aria-label={`Change icon for ${item.name} (currently ${AREA_ICON_LABELS[iconId]})`}
              data-testid={`${testIdPrefix}domain-picker-icon-row-${item.slug}`}
              data-icon-id={iconId}
              onClick={() =>
                setEditingSlug((current) =>
                  current === item.slug ? null : item.slug,
                )
              }
            >
              <span className="area-icons-editor__glyph" aria-hidden="true">
                <Icon size={14} strokeWidth={1.9} />
              </span>
              {showDots && item.dotColor ? (
                <span
                  className="domain-switcher__dot"
                  style={{ backgroundColor: item.dotColor }}
                  aria-hidden="true"
                />
              ) : null}
              <span className="area-icons-editor__name">{item.name}</span>
            </button>
          );
        })}
      </div>

      {editingItem ? (
        <div
          className="area-icons-editor__picker"
          role="region"
          aria-label={`Pick an icon for ${editingItem.name}`}
          data-testid={`${testIdPrefix}domain-picker-icon-grid-${editingItem.slug}`}
        >
          <div className="area-icons-editor__picker-bar">
            <span className="area-icons-editor__picker-title">
              Icon for <strong>{editingItem.name}</strong>
            </span>
            {areaIcons?.[editingItem.slug] ? (
              <button
                type="button"
                className="area-icons-editor__reset"
                data-testid={`${testIdPrefix}domain-picker-icon-default-${editingItem.slug}`}
                onClick={() => {
                  onPickIcon(editingItem.slug, null);
                  setEditingSlug(null);
                }}
              >
                Use default
              </button>
            ) : null}
          </div>
          <div className="area-icons-editor__grid">
            {AREA_ICON_IDS.map((iconId) => {
              const Icon = AREA_ICON_COMPONENTS[iconId];
              const currentId = resolveAreaIconId(
                editingItem.slug,
                areaIcons,
                editingItem.name,
              );
              const active = currentId === iconId;
              const defaultId = defaultAreaIconId(
                editingItem.slug,
                editingItem.name,
              );
              return (
                <button
                  key={iconId}
                  type="button"
                  className={`area-icons-editor__choice${active ? " is-active" : ""}`}
                  aria-label={AREA_ICON_LABELS[iconId]}
                  aria-pressed={active}
                  title={AREA_ICON_LABELS[iconId]}
                  data-testid={`${testIdPrefix}domain-picker-icon-choice-${editingItem.slug}-${iconId}`}
                  onClick={() => {
                    onPickIcon(
                      editingItem.slug,
                      iconId === defaultId ? null : iconId,
                    );
                    setEditingSlug(null);
                  }}
                >
                  <Icon size={15} strokeWidth={1.85} aria-hidden="true" />
                </button>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
}
