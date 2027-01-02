import {
  CalendarCheck,
  Compass,
  Home,
  Map,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { SegmentedControl, SegmentedControlItem } from "@ui-sdk/react/segmented-control";
import type { WingSwitcherVariant } from "@/lib/themes/theme-file";
import { WING_IDS, WING_LABELS, type WingId } from "./wing.ts";
import { useWing } from "./WingProvider";

/** The initials variant's mark for each wing: one letter, named for a screen reader. */
const WING_INITIALS: Record<WingId, string> = {
  home: "H",
  define: "D",
  plan: "P",
  execute: "A",
  review: "R",
};

/** The icons variant's mark for each wing: one distinct glyph per phase of the loop. */
const WING_ICONS: Record<WingId, LucideIcon> = {
  home: Home,
  define: Compass,
  plan: Map,
  execute: Zap,
  review: CalendarCheck,
};

/**
 * The five wings, as one control.
 *
 * It lives in the sidebar's own top band, sharing the row with the sheet's top
 * bar: the wings are the sidebar's first level, and the rows under them are the
 * active wing's pages. It used to sit in the sheet's top bar, where it pushed
 * the domain lens off the band's centre.
 *
 * The control itself is `@ui-sdk/react`'s segmented control (the first
 * primitive adopted from the library): keyboard roving, the radio semantics and
 * the focus rules are the library's, while the classes and the palette stay the
 * app's. A theme or operator pick may choose `labels`, `initials`, or `icons`;
 * it changes the presentation, never the value the shell stores.
 */
export function WingTabs({
  variant = "labels",
}: {
  variant?: WingSwitcherVariant;
}) {
  const { active, selectWing } = useWing();

  return (
    <SegmentedControl
      className={`ui-segmented nav-rail__wings nav-rail__wings--${variant}`}
      aria-label="App wing"
      value={active}
      onValueChange={(next) => {
        if (next) selectWing(next as WingId);
      }}
    >
      {WING_IDS.map((wing) => {
        const Icon = WING_ICONS[wing];
        return (
          <SegmentedControlItem
            key={wing}
            className="ui-segmented__option"
            value={wing}
            aria-label={variant === "labels" ? undefined : WING_LABELS[wing]}
            title={variant === "labels" ? undefined : WING_LABELS[wing]}
          >
            {variant === "initials" ? (
              <span className="nav-rail__wing-initial" aria-hidden="true">
                {WING_INITIALS[wing]}
              </span>
            ) : variant === "icons" ? (
              <Icon
                size={13}
                strokeWidth={1.9}
                className="nav-rail__wing-icon"
                aria-hidden="true"
              />
            ) : (
              WING_LABELS[wing]
            )}
          </SegmentedControlItem>
        );
      })}
    </SegmentedControl>
  );
}
