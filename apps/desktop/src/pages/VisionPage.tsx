import "@/styles/define.css";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  ArrowUpRight,
  FileText,
  Image as ImageIcon,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
} from "lucide-react";
import {
  BASE_AREA_SLUG,
  liveAreas,
  type IdealStateIndexEntry,
  type Result,
} from "@lifequest/vault-core/pure";
import { DefineDoctrineWorkspace } from "@/components/doctrine/DefineDoctrineWorkspace";
import { IdealStateSceneEditor } from "@/components/doctrine/IdealStateWorkspace";
import { VisionBoardPanel } from "@/components/images/VisionBoardPanel";
import { useDomainLens } from "@/components/shell/useActiveDomain";
import { WingEyebrow } from "@/components/shell/WingEyebrow";
import { Button } from "@/components/ui/Button";
import { api } from "@/lib/ipc";
import { useVault } from "@/state/VaultProvider";

type VisionSelection =
  | { kind: "core"; slug: string }
  | { kind: "scene"; docId: string | null }
  | { kind: "board"; scopeSlug: string | null };

/**
 * Unified Vision page under Define (Option C outline + Option A manuscript & ledger):
 *
 * Combines Core Vision doctrine (`what.md` per live area), Ideal State freeform
 * scenes (`notes/ideal-state/*.md`), and Visual Boards (`assets/board.json` &
 * area boards) into one coherent outline navigator.
 */
export default function VisionPage() {
  const { snapshot, reloadGeneration } = useVault();
  const lens = useDomainLens();
  const [searchParams, setSearchParams] = useSearchParams();

  const domains = useMemo(() => {
    const allLive = liveAreas(snapshot?.domains ?? []);
    if (lens.kind === "domain") {
      return allLive.filter((d) => d.slug === lens.slug);
    }
    return allLive;
  }, [snapshot?.domains, lens]);

  const [scenes, setScenes] = useState<IdealStateIndexEntry[]>([]);
  const [revCounts, setRevCounts] = useState<Record<string, number>>({});
  const [boardCounts, setBoardCounts] = useState<Record<string, number>>({});
  const [outlineOpen, setOutlineOpen] = useState(true);
  const [newDraftTick, setNewDraftTick] = useState(0);

  const loadScenes = useCallback(async () => {
    try {
      const fn = api().idealStateList;
      if (typeof fn !== "function") return [];
      const res = await fn();
      if (res && res.ok && Array.isArray(res.value)) {
        const readable = res.value.filter((entry) => !entry.error);
        setScenes(readable);
        return readable;
      }
      return [];
    } catch {
      return [];
    }
  }, []);

  useEffect(() => {
    void loadScenes();
  }, [loadScenes, reloadGeneration]);

  // Load quiet revision badges for Core Vision areas.
  useEffect(() => {
    let cancelled = false;
    if (domains.length === 0) return;
    void (async () => {
      const pairs = await Promise.all(
        domains.map(async (d) => {
          try {
            const fn = api().documentHistory;
            if (typeof fn !== "function") return [d.slug, 0] as const;
            const res = (await fn(d.slug, "what")) as Result<unknown[]> | null;
            return [d.slug, res && res.ok && Array.isArray(res.value) ? res.value.length : 0] as const;
          } catch {
            return [d.slug, 0] as const;
          }
        }),
      );
      if (cancelled) return;
      const next: Record<string, number> = {};
      for (const [slug, count] of pairs) next[slug] = count;
      setRevCounts(next);
    })();
    return () => {
      cancelled = true;
    };
  }, [domains, reloadGeneration]);

  // Load block counts for visual boards shown in the outline.
  const boardTargets = useMemo(() => {
    if (lens.kind === "domain") {
      const area = domains[0];
      return area
        ? [{ key: area.slug, scopeSlug: area.slug, label: `${area.meta.name} Board` }]
        : [];
    }
    const items: { key: string; scopeSlug: string | null; label: string }[] = [
      { key: "__life__", scopeSlug: null, label: "Life Vision Board" },
    ];
    for (const d of domains) {
      if (d.slug === BASE_AREA_SLUG) continue;
      items.push({ key: d.slug, scopeSlug: d.slug, label: `${d.meta.name} Board` });
    }
    return items;
  }, [domains, lens]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const pairs = await Promise.all(
        boardTargets.map(async (t) => {
          try {
            const fn = api().imagesBoardGet;
            if (typeof fn !== "function") return [t.key, 0] as const;
            const res = await fn(t.scopeSlug);
            return [t.key, res && res.ok ? res.value.blocks.length : 0] as const;
          } catch {
            return [t.key, 0] as const;
          }
        }),
      );
      if (cancelled) return;
      const next: Record<string, number> = {};
      for (const [key, count] of pairs) next[key] = count;
      setBoardCounts(next);
    })();
    return () => {
      cancelled = true;
    };
  }, [boardTargets, reloadGeneration]);

  // Resolve initial / query-driven selection.
  const tabParam = searchParams.get("tab");
  const docParam = searchParams.get("doc");
  const areaParam = searchParams.get("area");

  const [selection, setSelection] = useState<VisionSelection>(() => {
    if (docParam) return { kind: "scene", docId: docParam };
    if (tabParam === "scenes") return { kind: "scene", docId: null };
    if (tabParam === "board") {
      return {
        kind: "board",
        scopeSlug: areaParam && areaParam !== BASE_AREA_SLUG ? areaParam : null,
      };
    }
    return { kind: "core", slug: areaParam ?? domains[0]?.slug ?? BASE_AREA_SLUG };
  });

  // React to query param changes (e.g. redirects from `/ideal-state?doc=...` or command palette links).
  useEffect(() => {
    if (docParam) {
      setSelection({ kind: "scene", docId: docParam });
      return;
    }
    if (tabParam === "scenes") {
      setSelection((prev) =>
        prev.kind === "scene"
          ? prev
          : { kind: "scene", docId: scenes[0]?.id ?? null },
      );
      return;
    }
    if (tabParam === "board") {
      setSelection({
        kind: "board",
        scopeSlug: areaParam && areaParam !== BASE_AREA_SLUG ? areaParam : null,
      });
      return;
    }
    if (areaParam && domains.some((d) => d.slug === areaParam)) {
      setSelection({ kind: "core", slug: areaParam });
    }
  }, [areaParam, docParam, domains, scenes, tabParam]);

  // Keep active Core Vision slug valid when the top domain lens changes.
  const effectiveSelection = useMemo<VisionSelection>(() => {
    if (selection.kind === "core") {
      if (domains.some((d) => d.slug === selection.slug)) return selection;
      return { kind: "core", slug: domains[0]?.slug ?? BASE_AREA_SLUG };
    }
    if (selection.kind === "board" && lens.kind === "domain") {
      return { kind: "board", scopeSlug: lens.slug };
    }
    return selection;
  }, [domains, lens, selection]);

  function selectCore(slug: string) {
    setSelection({ kind: "core", slug });
    setSearchParams({ area: slug }, { replace: true });
  }

  function selectScene(docId: string | null) {
    setSelection({ kind: "scene", docId });
    if (docId) {
      setSearchParams({ tab: "scenes", doc: docId }, { replace: true });
    } else {
      setSearchParams({ tab: "scenes" }, { replace: true });
    }
  }

  function startNewScene() {
    setNewDraftTick((t) => t + 1);
    selectScene(null);
  }

  function selectBoard(scopeSlug: string | null) {
    setSelection({ kind: "board", scopeSlug });
    if (scopeSlug) {
      setSearchParams({ tab: "board", area: scopeSlug }, { replace: true });
    } else {
      setSearchParams({ tab: "board" }, { replace: true });
    }
  }

  // Board preview strip shown cleanly under the Core Vision paper sheet.
  const currentCoreBoardScope =
    effectiveSelection.kind === "core"
      ? effectiveSelection.slug === BASE_AREA_SLUG
        ? null
        : effectiveSelection.slug
      : null;
  const currentCoreBoardKey = currentCoreBoardScope ?? "__life__";
  const currentCoreBoardCount = boardCounts[currentCoreBoardKey] ?? 0;
  const currentCoreAreaName =
    effectiveSelection.kind === "core"
      ? (domains.find((d) => d.slug === effectiveSelection.slug)?.meta.name ?? "Life")
      : "Life";

  return (
    <div
      className={`vision-dossier${outlineOpen ? "" : " vision-dossier--collapsed"}`}
      data-testid="vision-unified-page"
    >
      {outlineOpen ? (
        <aside className="vision-outline" data-testid="vision-outline">
          <div className="vision-outline__head">
            <div>
              <div className="vision-outline__eyebrow">Define · Unified</div>
              <div className="vision-outline__title">Vision &amp; Ideal State</div>
            </div>
            <Button
              variant="ghost"
              title="Collapse outline"
              aria-label="Collapse outline"
              onClick={() => setOutlineOpen(false)}
            >
              <PanelLeftClose size={14} aria-hidden />
            </Button>
          </div>

          <section className="vision-outline__group">
            <div className="vision-outline__group-head">
              <span>Core Vision</span>
            </div>
            <ul className="vision-outline__list">
              {domains.map((domain) => {
                const doc = domain.documents.what;
                const active =
                  effectiveSelection.kind === "core" &&
                  effectiveSelection.slug === domain.slug;
                const revs = revCounts[domain.slug] ?? 0;
                return (
                  <li key={domain.slug}>
                    <button
                      type="button"
                      className={`vision-outline__item${active ? " is-active" : ""}`}
                      data-testid={`vision-outline-core-${domain.slug}`}
                      aria-current={active ? "page" : undefined}
                      onClick={() => selectCore(domain.slug)}
                    >
                      <span className="vision-outline__item-left">
                        <span
                          className={`define-dot ${
                            doc?.locked ? "define-dot--locked" : "define-dot--draft"
                          }`}
                          aria-hidden
                        />
                        <span className="vision-outline__item-label">
                          {domain.meta.name}
                        </span>
                      </span>
                      {revs > 0 ? (
                        <span className="vision-outline__meta">v{revs}</span>
                      ) : null}
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>

          <section className="vision-outline__group" data-testid="vision-ideal-scenes-group">
            <div className="vision-outline__group-head">
              <span>Ideal State</span>
              <button
                type="button"
                className="vision-outline__add"
                data-testid="ideal-state-new"
                onClick={startNewScene}
              >
                <Plus size={12} aria-hidden />
                <span>New</span>
              </button>
            </div>
            {scenes.length === 0 ? (
              <p className="vision-outline__empty muted">
                No scenes yet. Add a titled future scene.
              </p>
            ) : (
              <ul className="vision-outline__list">
                {scenes.map((scene) => {
                  const active =
                    effectiveSelection.kind === "scene" &&
                    effectiveSelection.docId === scene.id;
                  return (
                    <li key={scene.id}>
                      <button
                        type="button"
                        className={`vision-outline__item${active ? " is-active" : ""}`}
                        data-testid={`ideal-state-doc-${scene.id}`}
                        aria-current={active ? "page" : undefined}
                        onClick={() => selectScene(scene.id)}
                      >
                        <span className="vision-outline__item-left">
                          <FileText size={13} aria-hidden />
                          <span className="vision-outline__item-label">
                            {scene.title ?? "Untitled"}
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section className="vision-outline__group">
            <div className="vision-outline__group-head">
              <span>Visual Boards</span>
            </div>
            <ul className="vision-outline__list">
              {boardTargets.map((target) => {
                const active =
                  effectiveSelection.kind === "board" &&
                  effectiveSelection.scopeSlug === target.scopeSlug;
                const count = boardCounts[target.key] ?? 0;
                return (
                  <li key={target.key}>
                    <button
                      type="button"
                      className={`vision-outline__item${active ? " is-active" : ""}`}
                      data-testid={`vision-outline-board-${target.key}`}
                      aria-current={active ? "page" : undefined}
                      onClick={() => selectBoard(target.scopeSlug)}
                    >
                      <span className="vision-outline__item-left">
                        <ImageIcon size={13} aria-hidden />
                        <span className="vision-outline__item-label">{target.label}</span>
                      </span>
                      <span className="vision-outline__meta">{count}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        </aside>
      ) : (
        <div className="vision-outline-reopen">
          <Button
            variant="ghost"
            title="Show Vision outline"
            aria-label="Show Vision outline"
            onClick={() => setOutlineOpen(true)}
          >
            <PanelLeftOpen size={15} aria-hidden />
          </Button>
        </div>
      )}

      <div className="vision-dossier__main">
        {effectiveSelection.kind === "core" ? (
          <DefineDoctrineWorkspace
            kind="what"
            selectedSlug={effectiveSelection.slug}
            onSelectSlug={selectCore}
            hideAreaRibbon
            bottomSlot={
              <button
                type="button"
                className="vision-board-strip"
                data-testid="vision-board-preview-strip"
                onClick={() => selectBoard(currentCoreBoardScope)}
              >
                <div className="vision-board-strip__left">
                  <ImageIcon size={15} aria-hidden />
                  <div>
                    <strong>
                      {currentCoreBoardScope
                        ? `${currentCoreAreaName} Vision Board`
                        : "Life Vision Board"}
                    </strong>
                    <span className="muted">
                      {currentCoreBoardCount === 0
                        ? "No visual blocks yet — open canvas to add images & prose"
                        : `${currentCoreBoardCount} ${currentCoreBoardCount === 1 ? "block" : "blocks"} on the board`}
                    </span>
                  </div>
                </div>
                <span className="vision-board-strip__cta">
                  <span>Open board</span>
                  <ArrowUpRight size={13} aria-hidden />
                </span>
              </button>
            }
          />
        ) : effectiveSelection.kind === "scene" ? (
          <IdealStateSceneEditor
            docId={effectiveSelection.docId}
            newDraftTick={newDraftTick}
            onCreated={(created) => {
              void loadScenes();
              selectScene(created.id);
            }}
            onSaved={() => {
              void loadScenes();
            }}
            onDeleted={(deletedId) => {
              void loadScenes().then((nextList) => {
                const remaining = nextList.filter((s) => s.id !== deletedId);
                if (remaining[0]) {
                  selectScene(remaining[0].id);
                } else {
                  selectCore(domains[0]?.slug ?? BASE_AREA_SLUG);
                }
              });
            }}
          />
        ) : (
          <div className="define-workspace define-workspace--embedded studio-sheet">
            <header className="define-header studio-sheet__head">
              <div className="define-header__left">
                <WingEyebrow page="Vision" />
                <h1 className="studio-sheet__title">
                  {effectiveSelection.scopeSlug
                    ? `${domains.find((d) => d.slug === effectiveSelection.scopeSlug)?.meta.name ?? effectiveSelection.scopeSlug} Vision Board`
                    : "Life Vision Board"}
                </h1>
                <p className="studio-sheet__lead">
                  Visual moodboard and blocks anchored to this vision.
                </p>
              </div>
            </header>
            <VisionBoardPanel scopeSlug={effectiveSelection.scopeSlug} />
          </div>
        )}
      </div>
    </div>
  );
}
