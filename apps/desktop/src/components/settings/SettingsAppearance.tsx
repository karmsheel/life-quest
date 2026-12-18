import { Monitor, Moon, Palette, Puzzle, Sun } from "lucide-react";
import { useTheme } from "@/components/theme/ThemeProvider";
import { Button } from "@/components/ui/Button";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { SettingsRow } from "@/components/ui/SettingsRow";
import { SettingsSection } from "@/components/ui/SettingsSection";
import type { ThemePreference } from "@/lib/theme";
import { AgentPickerControls } from "./AgentPickerControls";
import { DomainPickerControls } from "./DomainPickerControls";
import { MaterialControls } from "./MaterialControls";
import { SceneControls } from "./SceneControls";
import { BackgroundControls } from "./BackgroundControls";
import { CompositionControls } from "./CompositionControls";
import { LayoutControls } from "./LayoutControls";
import { SkinPicker } from "./SkinPicker";
import { ThemeFiles } from "./ThemeFiles";

const THEME_OPTIONS = [
  {
    value: "system" as ThemePreference,
    label: "System",
    icon: <Monitor size={14} />,
  },
  {
    value: "light" as ThemePreference,
    label: "Light",
    icon: <Sun size={14} />,
  },
  {
    value: "dark" as ThemePreference,
    label: "Dark",
    icon: <Moon size={14} />,
  },
];

export function SettingsAppearance() {
  const { preference, setPreference } = useTheme();

  return (
    <SettingsSection
      icon={<Palette size={16} />}
      title="Appearance"
      subtitle="Mode, palettes, and full appearance controls"
    >
      <SettingsRow
        label="Customizations studio"
        description="Pick full studio themes (layout, components, feel, and palette), save modified looks, and assign per-area themes."
        action={
          <Button variant="outline" to="/customizations">
            <Puzzle size={13} aria-hidden />
            Open Customizations
          </Button>
        }
      />
      <SettingsRow
        className="settings-card__row--theme"
        label="Mode & palette"
        description="Choose Light, Dark, or System mode and star the palettes you want in the top-right quick menu."
        action={
          <SegmentedControl
            value={preference}
            options={THEME_OPTIONS}
            ariaLabel="Color mode"
            onChange={setPreference}
          />
        }
      />
      <SkinPicker />
      <MaterialControls />
      <SceneControls />
      <BackgroundControls />
      <CompositionControls />
      <LayoutControls />
      {/* The lens's shape, beside Layout's place and frame. Same override,
          its own "yours" marker; Layout's Reset clears it with the rest. */}
      <DomainPickerControls />
      {/* The picker's own section: same chrome override, its own "yours"
          marker, and the Layout section's Reset clears it with the rest. */}
      <AgentPickerControls />
      <ThemeFiles />
    </SettingsSection>
  );
}
