/**
 * Pure JSON-schema definitions for the companion's theme tools.
 *
 * Kept separate from `theme-tools.ts` (which imports Electron and profile I/O)
 * so `pairing-door.ts` can advertise these definitions without pulling Electron
 * into plain-Node E2E rigs.
 */
import type { MapToolDef } from "@lifequest/vault-core";

export const THEME_TOOL_DEFS: MapToolDef[] = [
  {
    name: "get_theme",
    description:
      "Read the app's theme files, the one currently kept, per-area theme assignments, the live mode/palette/overrides the operator is currently wearing, and the pictures stored in the profile. Use it before writing so you iterate from what the operator is wearing instead of guessing. Returns keptFile, areaThemes, live (mode, resolvedMode, palette, modified, activeArea, activeThemeFile, overrides), each theme's resolved scene, chrome, material, composition, and backgrounds/ inventory.",
    parameters: { type: "object", properties: {}, required: [] },
  },
  {
    name: "validate_theme",
    description:
      "Dry-run one theme object without writing anything. Returns ok, or the field error (and, for palettes, the WCAG pair that fails contrast) in a sentence you can act on.",
    parameters: {
      type: "object",
      properties: {
        theme: {
          type: "object",
          description:
            "The theme object: { name (slug), label, description?, chrome?, material?, scene?, composition?, colors?, darkColors? }.",
        },
      },
      required: ["theme"],
    },
  },
  {
    name: "write_theme",
    description:
      "Write a theme file into the app profile's themes/ directory. The operator's window wears it at once as a 10-second preview with Keep and Revert, so never describe it to them as applied until they keep it. This is presentation only: no Decision, nothing written to the vault.",
    parameters: {
      type: "object",
      properties: {
        theme: {
          type: "object",
          description:
            "The theme object: { name (slug), label, description?, chrome?, material?, scene?, composition?, colors?, darkColors? }.",
        },
        file: {
          type: "string",
          description:
            "Optional file name to write (lowercase slug + .json). Defaults to <name>.json.",
        },
      },
      required: ["theme"],
    },
  },
  {
    name: "store_background_picture",
    description:
      "Copy a picture from the open vault into the app profile's backgrounds/ folder and return the stored file name. The source must be an image file inside the vault (e.g. images/files/<id>.png) — never a URL or a path outside the vault. Nothing the operator sees changes until a theme names the returned file in scene.background.image.file; write_theme then previews and Keep/Revert is still the consent.",
    parameters: {
      type: "object",
      properties: {
        source: {
          type: "string",
          description: "Vault-relative image path, e.g. images/files/<id>.png",
        },
      },
      required: ["source"],
    },
  },
];
