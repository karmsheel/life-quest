/**
 * Read-only vault data projector for sandboxed extension dashboard cards.
 *
 * Enforces LAWS/EXTENSIONS.md: a card receives ONLY the read-only slices it
 * declared in `manifest.reads`, filtered by the active area lens (`domainSlug`
 * or `null` for Overview). Never exposes file paths, secrets, or write handles.
 */
import {
  filterByLens,
  isAreaLive,
  liveDomainSlugs,
  loadGoals,
  loadMapState,
  openVault,
  overviewLens,
  readLogTail,
  recordVisible,
  todayLocalIso,
  withLiveAreas,
  type DomainLens,
  type ExtensionCardRead,
  type Result,
} from "@lifequest/vault-core";

export async function buildExtensionCardData(
  root: string,
  reads: readonly ExtensionCardRead[],
  domainSlug: string | null,
): Promise<Result<Record<string, unknown>>> {
  try {
    const today = todayLocalIso();
    const readSet = new Set<ExtensionCardRead>(reads);
    // Overview needs the vault's live areas before any slice is projected:
    // an overview lens without `liveSlugs` shows every record, including
    // locked and archived areas. Fail closed if the snapshot cannot be read.
    const snap =
      domainSlug === null || readSet.has("domains") ? await openVault(root) : null;
    const liveSlugs = snap?.ok ? liveDomainSlugs(snap.value.domains) : [];
    const lens: DomainLens =
      domainSlug !== null
        ? { kind: "domain", slug: domainSlug }
        : withLiveAreas(overviewLens(), liveSlugs);
    const out: Record<string, unknown> = {
      today,
      lens: domainSlug !== null ? lens : overviewLens(),
    };

    let domainNameBySlug = new Map<string, string>();
    if (readSet.has("domains")) {
      if (snap?.ok) {
        const live = snap.value.domains
          .filter((d) => isAreaLive(d))
          .filter((d) => domainSlug === null || d.slug === domainSlug)
          .map((d) => ({
            slug: d.slug,
            name: d.meta.name,
            color: d.meta.color,
            description: d.meta.description,
          }));
        domainNameBySlug = new Map(live.map((d) => [d.slug, d.name]));
        out.domains = live;
      } else {
        out.domains = [];
      }
    }

    if (readSet.has("goals")) {
      const goalsRes = await loadGoals(root);
      if (goalsRes.ok) {
        const filtered = filterByLens(goalsRes.value, lens).map((g) => {
          const domainName = (g.domainSlug && domainNameBySlug.get(g.domainSlug)) || g.domainSlug || "Life";
          const pct =
            typeof g.current === "number" && typeof g.target === "number" && g.target > 0
              ? Math.max(0, Math.min(100, Math.round((g.current / g.target) * 100)))
              : null;
          const metaLine = [domainName, g.deadline || null, pct !== null ? `${pct}%` : null]
            .filter(Boolean)
            .join(" · ");
          return {
            id: g.id,
            title: g.name,
            domainSlug: g.domainSlug,
            domainName,
            status: g.status,
            deadline: g.deadline ?? null,
            target: g.target,
            current: g.current,
            unit: g.metric,
            pct: pct ?? 0,
            hasPct: pct !== null,
            metaLine,
          };
        });
        out.goals = filtered;
        const activeGoals = filtered.filter((g) => g.status === "open");
        out.activeGoals = activeGoals.slice(0, 6);
        out.upcomingDeadlines = activeGoals
          .filter((g) => typeof g.deadline === "string" && g.deadline >= today)
          .sort((a, b) => String(a.deadline).localeCompare(String(b.deadline)))
          .slice(0, 4);
      } else {
        out.goals = [];
        out.activeGoals = [];
        out.upcomingDeadlines = [];
      }
    }

    if (readSet.has("events") || readSet.has("tasks")) {
      const mapRes = await loadMapState(root);
      if (mapRes.ok) {
        if (readSet.has("events")) {
          const allEvents = mapRes.value.years.flatMap((y) => y.events);
          out.events = filterByLens(allEvents, lens)
            .filter((ev) => ev.date >= today)
            .sort((a, b) => a.date.localeCompare(b.date))
            .slice(0, 40)
            .map((ev) => ({
              id: ev.id,
              title: ev.title,
              date: ev.date,
              domainSlug: ev.domainSlug,
            }));
        }
        if (readSet.has("tasks")) {
          out.tasks = mapRes.value.tasks
            .filter((t) => recordVisible(lens, t.links.domainSlug ?? null))
            .slice(0, 60)
            .map((t) => ({
              id: t.id,
              title: t.title,
              column: t.column,
              domainSlug: t.links.domainSlug ?? null,
              dueDate: t.links.date ?? null,
            }));
        }
      } else {
        if (readSet.has("events")) out.events = [];
        if (readSet.has("tasks")) out.tasks = [];
      }
    }

    if (readSet.has("log")) {
      const logRes = await readLogTail(root, 20);
      if (logRes.ok) {
        out.log = logRes.value
          .filter((entry) => recordVisible(lens, entry.domainSlug))
          .slice(0, 15)
          .map((entry) => ({
            id: entry.id,
            timestamp: entry.createdAt,
            type: entry.type,
            domainSlug: entry.domainSlug,
            summary: entry.summary,
          }));
      } else {
        out.log = [];
      }
    }

    out.counts = {
      activeGoals: Array.isArray(out.activeGoals) ? out.activeGoals.length : 0,
      goals: Array.isArray(out.goals) ? out.goals.length : 0,
      domains: Array.isArray(out.domains) ? out.domains.length : 0,
      events: Array.isArray(out.events) ? out.events.length : 0,
      tasks: Array.isArray(out.tasks) ? out.tasks.length : 0,
      log: Array.isArray(out.log) ? out.log.length : 0,
    };

    return { ok: true, value: out };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
