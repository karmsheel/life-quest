import {
  Activity,
  BookOpen,
  Brain,
  Briefcase,
  Building2,
  Camera,
  Coffee,
  Coins,
  Compass,
  Dumbbell,
  Flame,
  Folder,
  Globe,
  GraduationCap,
  Heart,
  HeartPulse,
  Home,
  Landmark,
  Layers,
  Leaf,
  Lightbulb,
  Music,
  Palette,
  PenTool,
  Plane,
  Rocket,
  Shield,
  Sparkles,
  Star,
  Sun,
  Target,
  TrendingUp,
  Users,
  Wallet,
  Wrench,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { COLOR_IDS } from "@lifequest/vault-core/map";
import type { DomainRecord } from "@lifequest/vault-core";
import type { AreaIconId } from "@/lib/themes/theme-file";

/** Lucide icon component for each closed AreaIconId. */
export const AREA_ICON_COMPONENTS: Readonly<Record<AreaIconId, LucideIcon>> = {
  compass: Compass,
  "heart-pulse": HeartPulse,
  heart: Heart,
  activity: Activity,
  dumbbell: Dumbbell,
  brain: Brain,
  "book-open": BookOpen,
  "graduation-cap": GraduationCap,
  lightbulb: Lightbulb,
  wallet: Wallet,
  coins: Coins,
  landmark: Landmark,
  "trending-up": TrendingUp,
  briefcase: Briefcase,
  "building-2": Building2,
  rocket: Rocket,
  target: Target,
  users: Users,
  home: Home,
  sun: Sun,
  sparkles: Sparkles,
  leaf: Leaf,
  flame: Flame,
  palette: Palette,
  music: Music,
  camera: Camera,
  "pen-tool": PenTool,
  globe: Globe,
  plane: Plane,
  shield: Shield,
  star: Star,
  zap: Zap,
  coffee: Coffee,
  wrench: Wrench,
  layers: Layers,
  folder: Folder,
};

/** Human-readable icon names for tooltips and accessible labels. */
export const AREA_ICON_LABELS: Readonly<Record<AreaIconId, string>> = {
  compass: "Compass",
  "heart-pulse": "Heart pulse",
  heart: "Heart",
  activity: "Activity",
  dumbbell: "Dumbbell",
  brain: "Brain",
  "book-open": "Book",
  "graduation-cap": "Graduation",
  lightbulb: "Lightbulb",
  wallet: "Wallet",
  coins: "Coins",
  landmark: "Bank",
  "trending-up": "Growth",
  briefcase: "Briefcase",
  "building-2": "Building",
  rocket: "Rocket",
  target: "Target",
  users: "People",
  home: "Home",
  sun: "Sun",
  sparkles: "Sparkles",
  leaf: "Leaf",
  flame: "Flame",
  palette: "Palette",
  music: "Music",
  camera: "Camera",
  "pen-tool": "Pen",
  globe: "Globe",
  plane: "Plane",
  shield: "Shield",
  star: "Star",
  zap: "Bolt",
  coffee: "Coffee",
  wrench: "Wrench",
  layers: "Layers",
  folder: "Folder",
};

const HEX_COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

/**
 * Default semantic map-token colors per seeded area, matching tokens.css's
 * day/night-calibrated `--map-*` palette so dots read cleanly in every theme
 * without introducing raw hex values in feature code.
 */
const DEFAULT_AREA_DOT_TOKENS: Readonly<Record<string, string>> = {
  health: "var(--map-green)",
  mind: "var(--map-purple)",
  intellectual: "var(--map-purple)",
  financial: "var(--map-gold)",
  finance: "var(--map-gold)",
  business: "var(--map-blue)",
  relationships: "var(--map-pink)",
  spiritual: "var(--map-teal)",
  career: "var(--map-orange)",
};

const FALLBACK_DOT_TOKENS: readonly string[] = [
  "var(--map-green)",
  "var(--map-blue)",
  "var(--map-purple)",
  "var(--map-gold)",
  "var(--map-pink)",
  "var(--map-teal)",
  "var(--map-orange)",
  "var(--map-red)",
];

/**
 * Resolve a safe CSS color for an area's visual dot.
 *
 * Uses the area's vault `meta.color` when it is a valid map color id or hex,
 * falling back to a deterministic semantic `--map-*` token so every area gets
 * a distinct, theme-calibrated color out of the box.
 */
export function areaDotColor(
  domain: Pick<DomainRecord, "slug"> & { meta: Pick<DomainRecord["meta"], "color"> },
): string {
  const raw = domain.meta.color?.trim();
  if (raw) {
    if ((COLOR_IDS as readonly string[]).includes(raw)) {
      return `var(--map-${raw})`;
    }
    if (HEX_COLOR.test(raw)) {
      return raw;
    }
  }
  const slug = domain.slug.trim().toLowerCase();
  if (slug in DEFAULT_AREA_DOT_TOKENS) {
    return DEFAULT_AREA_DOT_TOKENS[slug]!;
  }
  let hash = 0;
  for (let i = 0; i < slug.length; i += 1) {
    hash = (hash * 31 + slug.charCodeAt(i)) >>> 0;
  }
  return FALLBACK_DOT_TOKENS[hash % FALLBACK_DOT_TOKENS.length]!;
}
