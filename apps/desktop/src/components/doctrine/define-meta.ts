import {
  DEFINE_KIND_ROUTES,
  type Actor,
  type DocumentKind,
  type DoctrineSourceRef,
  type ReviewCadence,
} from "@lifequest/vault-core/pure";

import type { EyebrowPage } from "@/components/shell/wing-eyebrow";

export type DefinePageMeta = {
  kind: DocumentKind;
  route: string;
  label: EyebrowPage;
  lead: string;
};

export const DEFINE_PAGE_META: Record<DocumentKind, DefinePageMeta> = {
  premise: {
    kind: "premise",
    route: DEFINE_KIND_ROUTES.premise,
    label: "Beliefs & Premise",
    lead: "Foundational beliefs and assumptions shaping how you see each area of life.",
  },
  principles: {
    kind: "principles",
    route: DEFINE_KIND_ROUTES.principles,
    label: "Principles",
    lead: "Non-negotiable operating rules and standards that guide decisions when things are hard.",
  },
  why: {
    kind: "why",
    route: DEFINE_KIND_ROUTES.why,
    label: "Purpose",
    lead: "The compelling reasons and deep motivation behind what you want in each area.",
  },
  what: {
    kind: "what",
    route: DEFINE_KIND_ROUTES.what,
    label: "Vision",
    lead: "The ideal state you are building toward — core vision, future scenes, and visual boards.",
  },
  how: {
    kind: "how",
    route: DEFINE_KIND_ROUTES.how,
    label: "Strategy",
    lead: "The concrete habits, systems, and action steps that turn your vision into reality.",
  },
};

const CADENCE_LABELS: Record<ReviewCadence, string> = {
  daily: "Daily Review",
  weekly: "Weekly Review",
  monthly: "Monthly Review",
  quarterly: "Quarterly Review",
  yearly: "Yearly Review",
};

export function formatShortDate(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export function formatCompactDate(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}

export function formatActorName(actor: Actor): string {
  return actor.type === "user" ? "You" : actor.name;
}

export function formatSourceRefLabel(ref: DoctrineSourceRef): string {
  if (ref.label && ref.label.trim().length > 0) return ref.label.trim();
  if (ref.type === "daily-note") {
    const d = new Date(`${ref.date}T12:00:00`);
    const nice = Number.isNaN(d.getTime())
      ? ref.date
      : d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
    return `Daily Journal · ${nice}`;
  }
  return `${CADENCE_LABELS[ref.cadence]} · ${ref.period}`;
}

export function sourceRefToHref(ref: DoctrineSourceRef): string {
  if (ref.type === "daily-note") {
    return `/documents/daily-journal?date=${encodeURIComponent(ref.date)}`;
  }
  const params = new URLSearchParams({ period: ref.period });
  if (ref.scope) params.set("scope", ref.scope);
  return `/review/${ref.cadence}?${params.toString()}`;
}
