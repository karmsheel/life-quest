import { resolveChrome, type ThemeFile } from "@/lib/themes/theme-file";
import { resolveSkinPalette } from "@/lib/themes/presets";
import { resolveSkin } from "@/lib/themes/registry";

interface ThemeWireframeProps {
  /** The theme file to sketch, or `null` for the built-in Default studio. */
  theme: ThemeFile | null;
  /** Active color mode so dual-palette themes sketch the matching half. */
  mode: "light" | "dark";
  /** Fallback palette name when the theme inherits the operator's palette. */
  activeSkinName: string;
}

/**
 * Architectural miniature preview of one Theme: shows rail placement, chat
 * side, agent-picker rail, composition shape (polar / grid / stack), and real
 * surface/accent colors so every theme card reads visually at a glance.
 */
export function ThemeWireframe({
  theme,
  mode,
  activeSkinName,
}: ThemeWireframeProps) {
  const chrome = resolveChrome(theme?.chrome);
  const baseSkin = resolveSkin(theme?.palette ?? activeSkinName);
  const basePalette = resolveSkinPalette(baseSkin, mode);
  const themePalette =
    mode === "dark" && theme?.darkColors
      ? theme.darkColors
      : theme?.colors ?? null;

  const bg = themePalette?.background ?? basePalette.background;
  const rail =
    themePalette?.muted ?? basePalette.sidebarBackground ?? basePalette.muted;
  const card = themePalette?.card ?? basePalette.card;
  const accent = themePalette?.primary ?? basePalette.primary;
  const border = themePalette?.border ?? basePalette.border;

  const floatingRail = chrome.navRail.place === "floating";
  const dockLeft = chrome.chatDock.side === "left";
  const agentRail =
    chrome.agentPicker.mode === "side-rail" ||
    chrome.agentPicker.mode === "floating-rail" ||
    chrome.agentPicker.recipe?.roster === "rail" ||
    chrome.agentPicker.recipe?.roster === "floating-rail";
  const floatingAgentRail =
    chrome.agentPicker.mode === "floating-rail" ||
    chrome.agentPicker.recipe?.roster === "floating-rail";
  const layout = theme?.composition?.layout ?? null;

  const railW = chrome.navRail.width === "narrow" ? 18 : 24;
  const railX = floatingRail ? 5 : 0;
  const railY = floatingRail ? 15 : 0;
  const railH = floatingRail ? 55 : 76;
  const railR = floatingRail ? 4 : 0;

  const dockW = 36;
  const leftEdge = railW + (floatingRail ? 8 : 0);
  const rightEdge = 160;
  const dockX = dockLeft ? leftEdge : rightEdge - dockW;
  const pageX = dockLeft ? leftEdge + dockW : leftEdge;
  const pageW = Math.max(48, rightEdge - leftEdge - dockW);

  return (
    <svg
      className="theme-wireframe"
      viewBox="0 0 160 76"
      aria-hidden="true"
      style={{ background: bg, borderColor: border }}
    >
      {/* Window topbar + area lens */}
      <rect x="0" y="0" width="160" height="10" fill={rail} opacity="0.9" />
      <rect
        x="58"
        y="2"
        width="44"
        height="6"
        rx="3"
        fill={card}
        stroke={border}
        strokeWidth="0.7"
      />
      <circle
        cx="80"
        cy="5"
        r="3.8"
        fill={card}
        stroke={accent}
        strokeWidth="1"
      />

      {/* Nav rail */}
      <rect
        x={railX}
        y={railY}
        width={railW}
        height={railH}
        rx={railR}
        fill={rail}
        stroke={floatingRail ? border : "none"}
        strokeWidth="0.8"
      />
      <rect
        x={railX + 3.5}
        y={railY + 12}
        width={railW - 7}
        height="3"
        rx="1.5"
        fill={accent}
        opacity="0.9"
      />
      <rect
        x={railX + 3.5}
        y={railY + 19}
        width={Math.max(6, railW - 10)}
        height="2.2"
        rx="1"
        fill={border}
      />
      <rect
        x={railX + 3.5}
        y={railY + 25}
        width={Math.max(8, railW - 8)}
        height="2.2"
        rx="1"
        fill={border}
      />
      <rect
        x={railX + 3.5}
        y={railY + 31}
        width={Math.max(5, railW - 12)}
        height="2.2"
        rx="1"
        fill={border}
      />

      {/* Chat dock */}
      <rect
        x={dockX}
        y="10"
        width={dockW}
        height="66"
        fill={bg}
        stroke={border}
        strokeWidth="0.6"
      />
      <rect
        x={dockX + 4}
        y="53"
        width={agentRail ? dockW - 14 : dockW - 8}
        height="15"
        rx="3"
        fill={card}
        stroke={accent}
        strokeWidth="0.8"
      />
      {agentRail ? (
        <rect
          x={dockX + dockW - 7.5}
          y={floatingAgentRail ? "40" : "16"}
          width="4.5"
          height={floatingAgentRail ? "28" : "52"}
          rx="2.2"
          fill={card}
          stroke={accent}
          strokeWidth="0.7"
        />
      ) : (
        <circle cx={dockX + dockW - 7} cy="47" r="2.8" fill={accent} />
      )}

      {/* Center studio page */}
      {layout === "polar" ? (
        <>
          <circle
            cx={pageX + pageW / 2}
            cy="43"
            r="23"
            fill="none"
            stroke={accent}
            strokeWidth="0.8"
            strokeDasharray="2 2"
            opacity="0.75"
          />
          <circle cx={pageX + pageW / 2 - 21} cy="34" r="3" fill={accent} />
          <circle cx={pageX + pageW / 2 + 21} cy="34" r="3" fill={accent} />
          <circle
            cx={pageX + pageW / 2}
            cy="20"
            r="3"
            fill={card}
            stroke={accent}
            strokeWidth="1"
          />
          <rect
            x={pageX + 16}
            y="30"
            width={Math.max(20, pageW - 32)}
            height="27"
            rx="4"
            fill={card}
            stroke={border}
            strokeWidth="0.8"
          />
        </>
      ) : layout === "grid" ? (
        <>
          <rect
            x={pageX + 5}
            y="15"
            width={(pageW - 18) / 3}
            height="11"
            rx="1.5"
            fill={card}
            stroke={accent}
            strokeWidth="0.8"
          />
          <rect
            x={pageX + 9 + (pageW - 18) / 3}
            y="15"
            width={(pageW - 18) / 3}
            height="11"
            rx="1.5"
            fill={card}
            stroke={border}
            strokeWidth="0.8"
          />
          <rect
            x={pageX + 13 + ((pageW - 18) / 3) * 2}
            y="15"
            width={(pageW - 18) / 3}
            height="11"
            rx="1.5"
            fill={card}
            stroke={border}
            strokeWidth="0.8"
          />
          <rect
            x={pageX + 5}
            y="31"
            width={pageW - 10}
            height="37"
            rx="1.5"
            fill={card}
            stroke={border}
            strokeWidth="0.8"
          />
        </>
      ) : layout === "stack" ? (
        <>
          <rect
            x={pageX + 7}
            y="15"
            width={pageW - 14}
            height="9"
            rx="1"
            fill={card}
            stroke={border}
            strokeWidth="0.7"
          />
          <line
            x1={pageX + 7}
            y1="30"
            x2={pageX + pageW * 0.58}
            y2="30"
            stroke={accent}
            strokeWidth="2"
          />
          <line
            x1={pageX + 7}
            y1="37"
            x2={pageX + pageW - 10}
            y2="37"
            stroke={border}
            strokeWidth="1.5"
          />
          <line
            x1={pageX + 7}
            y1="43"
            x2={pageX + pageW - 16}
            y2="43"
            stroke={border}
            strokeWidth="1.5"
          />
          <line
            x1={pageX + 7}
            y1="49"
            x2={pageX + pageW - 22}
            y2="49"
            stroke={border}
            strokeWidth="1.5"
          />
          <rect
            x={pageX + 7}
            y="57"
            width={pageW - 14}
            height="10"
            rx="1"
            fill={card}
            stroke={border}
            strokeWidth="0.7"
          />
        </>
      ) : (
        <>
          <rect
            x={pageX + 5}
            y="16"
            width={(pageW - 14) / 2}
            height="24"
            rx="4"
            fill={card}
            stroke={border}
            strokeWidth="0.8"
          />
          <rect
            x={pageX + 9 + (pageW - 14) / 2}
            y="16"
            width={(pageW - 14) / 2}
            height="24"
            rx="4"
            fill={card}
            stroke={border}
            strokeWidth="0.8"
          />
          <rect
            x={pageX + 5}
            y="44"
            width={pageW - 10}
            height="24"
            rx="4"
            fill={card}
            stroke={border}
            strokeWidth="0.8"
          />
        </>
      )}
    </svg>
  );
}
