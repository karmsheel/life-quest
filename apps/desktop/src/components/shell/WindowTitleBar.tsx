import { useEffect, useState } from "react";
import { Copy, Minus, Square, X } from "lucide-react";
import { SettingsMenu } from "@/components/settings/SettingsMenu";
import { useChatDock } from "@/state/ChatDockProvider";
import { useNavDock } from "@/state/NavDockProvider";
import { useVault } from "@/state/VaultProvider";
import { useTheme } from "@/components/theme/ThemeProvider";
import {
  resolveDomainPicker,
  resolveDomainPickerLocation,
} from "@/lib/themes/theme-file";
import { CompositionSlot } from "@/components/composition/CompositionSlot";
import { DomainSwitcher } from "./DomainSwitcher";
import { LayoutsMenu } from "./LayoutsMenu";
import { ThemeQuickMenu } from "./ThemeQuickMenu";
import { windowTitleLabel } from "./window-title";

export function WindowTitleBar() {
  const { snapshot } = useVault();
  const { collapsed: navCollapsed } = useNavDock();
  const { present: chatPresent } = useChatDock();
  const { chrome: themeChrome } = useTheme();
  const label = windowTitleLabel(snapshot?.lifequest.name);
  const [fallbackControls, setFallbackControls] = useState(false);
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    document.title = label;
  }, [label]);

  useEffect(() => {
    const chrome = window.lifequest?.windowChrome;
    if (!chrome) return;

    let cancelled = false;
    void chrome.get().then((info) => {
      if (!cancelled) {
        setFallbackControls(!info.overlay && info.platform !== "darwin");
      }
    });
    void chrome.isMaximized().then((value) => {
      if (!cancelled) setMaximized(value);
    });
    const unsub = chrome.onMaximizeChange(setMaximized);

    return () => {
      cancelled = true;
      unsub();
    };
  }, []);

  const chrome = window.lifequest?.windowChrome;
  const showTrailing = chatPresent || (fallbackControls && Boolean(chrome));
  const lensRecipe = resolveDomainPicker(themeChrome.domainPicker);
  const lensLocation = resolveDomainPickerLocation(themeChrome.domainPicker);
  const isTopLocation =
    lensLocation === "top-left" ||
    lensLocation === "top-center" ||
    lensLocation === "top-right";
  // Vertical stacks and bottom locations anchor inside the page (AppShell);
  // top locations for horizontal strips and dropdowns ride in the title bar.
  const showTitlebarLens =
    chatPresent &&
    themeChrome.domainSwitcher.place === "titlebar-center" &&
    isTopLocation &&
    lensRecipe.arrangement !== "stack";
  const lensClass =
    lensLocation === "top-left"
      ? "window-titlebar__lens window-titlebar__lens--leading"
      : lensLocation === "top-right"
        ? "window-titlebar__lens window-titlebar__lens--trailing"
        : "window-titlebar__lens";
  const lensAlign =
    lensLocation === "top-left"
      ? "start"
      : lensLocation === "top-right"
        ? "end"
        : "center";

  return (
    <header
      className="window-titlebar"
      data-nav-collapsed={navCollapsed ? "true" : undefined}
      data-nav-place={themeChrome.navRail.place}
    >
      {/*
        The domain lens, raised into the window's strip when positioned along
        the top edge (left, center, or right). Vertical stacks and bottom
        locations mount inside the page pane instead (see AppShell).
      */}
      {showTitlebarLens ? (
        <div
          className={lensClass}
          data-chrome-slot="domain"
          data-chrome-place="titlebar-center"
          data-lens-align={lensAlign}
          data-lens-location={lensLocation}
        >
          <DomainSwitcher />
        </div>
      ) : null}
      {/*
        The leading track is the window's drag handle, and also hosts optional
        `titlebar.left` composition telemetry widgets when the active theme
        places them there. The box stays because the tab is centred by the two
        outer tracks sharing the slack equally, and this is the leading one of
        that pair.
      */}
      <div className="window-titlebar__leading">
        {chatPresent ? <CompositionSlot region="titlebar.left" /> : null}
      </div>
      {showTrailing ? (
        <div className="window-titlebar__trailing">
          {chatPresent ? (
            <>
              {/*
                The day/night control, and the settings it belongs with. The
                keyboard-shortcuts reference moved into the dock's own bottom
                bar, where the surfaces it switches between live: the strip no
                longer carries a second way to change what the dock shows.

                The layouts picker leads the cluster: the window's own shape
                first, then how it looks (the palette), then where its settings
                live (the gear). It changes the window's arrangement — the
                studio, the even split either way round, or the agent alone.
                Full-screen chat still has its own door in the dock's top row
                and its Mod+Shift+F shortcut; the picker's "Full agent" card
                writes that same state rather than opening a second mode, so the
                two cannot disagree.

                The gear is a plain link to the settings sheet now: the palette
                and theme quick menu that once opened under it hangs off the
                day/night control instead, so the strip offers one way into each.
              */}
              <LayoutsMenu className="window-titlebar__btn" />
              <ThemeQuickMenu className="window-titlebar__btn" />
              <SettingsMenu className="window-titlebar__settings" />
            </>
          ) : null}
          {fallbackControls && chrome ? (
            <div className="window-titlebar__controls">
              <button
                type="button"
                className="window-titlebar__btn"
                aria-label="Minimize"
                onClick={() => chrome.minimize()}
              >
                <Minus size={14} aria-hidden />
              </button>
              <button
                type="button"
                className="window-titlebar__btn"
                aria-label={maximized ? "Restore" : "Maximize"}
                onClick={() => chrome.toggleMaximize()}
              >
                {maximized ? (
                  <Copy size={12} aria-hidden />
                ) : (
                  <Square size={12} aria-hidden />
                )}
              </button>
              <button
                type="button"
                className="window-titlebar__btn window-titlebar__btn--close"
                aria-label="Close"
                onClick={() => chrome.close()}
              >
                <X size={14} aria-hidden />
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
    </header>
  );
}
