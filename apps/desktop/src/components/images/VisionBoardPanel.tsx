import { useCallback, useEffect, useRef, useState } from "react";
import type { Asset, Result, VisionBoardBlock, VisionBoardLayout } from "@lifequest/vault-core";
import {
  VisionBoardEditor,
  type BoardStatus,
  type VisionGenerateImageInput,
} from "./VisionBoardEditor";
import { looksLikeImage, prepareImageFile } from "./image-files";
import { useAssetUrls } from "@/components/library/useAssetUrls";
import { useDomainLens } from "@/components/shell/useActiveDomain";
import { api } from "@/lib/ipc";
import { useVault } from "@/state/VaultProvider";

/** What the panel's generate callback answers with: the stored Library asset. */
type GeneratedVisionImage = {
  asset: Asset;
  revisedPrompt: string | null;
};

/** How long the page waits after the last change before it writes the document. */
const AUTOSAVE_DELAY_MS = 700;

/**
 * The vision board: the one long document written in blocks, on the Vision
 * page under Define.
 *
 * The board is scoped to the active area lens: the Life lens edits the
 * vault-level board (`assets/board.json`), and an area lens edits that area's
 * own board (`domains/<slug>/vision-board.json`). Pictures dropped on an area
 * board are filed under that area in the Library.
 *
 * The pictures themselves live in the Images library; this panel only names
 * them by id. So the document keeps its place when a picture is removed from
 * the library — the image block draws as missing until it is replaced — and the
 * library can be browsed, captioned and pruned without touching a sentence of
 * the vision.
 *
 * The panel owns the vault reads (the library, for the picker and the
 * pictures), the autosave, and the errors; `VisionBoardEditor` owns only the
 * interaction state. A picture dropped or pasted into the document is uploaded
 * through the same library call the Images page uses, then inserted as a block.
 * A generated picture goes through the companion's sealed endpoint on main and
 * comes back as the same kind of Library asset, tagged to the active area.
 */
export function VisionBoardPanel({
  scopeSlug,
}: {
  /** Override the area lens when embedded in the unified Vision outline. `null` = Life board. */
  scopeSlug?: string | null;
} = {}) {
  const { snapshot } = useVault();
  const lens = useDomainLens();
  const boardScopeSlug =
    scopeSlug !== undefined
      ? scopeSlug
      : lens.kind === "domain"
        ? lens.slug
        : null;
  const areaName = boardScopeSlug
    ? (snapshot?.domains.find((domain) => domain.slug === boardScopeSlug)?.meta.name ?? boardScopeSlug)
    : null;
  const title = areaName ? `${areaName} Vision board` : "Vision board";

  const [images, setImages] = useState<Asset[] | null>(null);
  const [blocks, setBlocks] = useState<VisionBoardBlock[]>([]);
  const [layout, setLayout] = useState<VisionBoardLayout>("canvas");
  const [loaded, setLoaded] = useState(false);
  const [status, setStatus] = useState<BoardStatus>("idle");
  const [error, setError] = useState<string | null>(null);

  const imagesRef = useRef<Asset[] | null>(null);
  imagesRef.current = images;
  const blocksRef = useRef<VisionBoardBlock[]>([]);
  blocksRef.current = blocks;
  const layoutRef = useRef<VisionBoardLayout>("canvas");
  layoutRef.current = layout;
  const scopeRef = useRef<string | null | undefined>(undefined);
  const dirty = useRef(false);
  const saveTimer = useRef<number | null>(null);

  const { urls, missing } = useAssetUrls(images);

  // ── load the pictures and the board for the active area lens ──────────────
  useEffect(() => {
    let cancelled = false;
    const previousScope = scopeRef.current;
    const scopeChanged = previousScope !== undefined && previousScope !== boardScopeSlug;

    // Leaving one area's board for another (or Life): flush the draft we were
    // about to save under the scope it belongs to before reading the next one.
    if (scopeChanged) {
      if (saveTimer.current !== null) {
        window.clearTimeout(saveTimer.current);
        saveTimer.current = null;
      }
      if (dirty.current) {
        void api()
          .imagesBoardSave({
            blocks: blocksRef.current,
            layout: layoutRef.current,
            domainSlug: previousScope ?? null,
          })
          .catch(() => undefined);
      }
      dirty.current = false;
      setBlocks([]);
      blocksRef.current = [];
      setLayout("canvas");
      layoutRef.current = "canvas";
      setLoaded(false);
    }
    scopeRef.current = boardScopeSlug;

    void (async () => {
      try {
        const [library, board] = await Promise.all([
          api().assetsList({ kind: "image" }),
          api().imagesBoardGet(boardScopeSlug),
        ]);
        if (cancelled) return;
        if (library.ok) {
          setImages(library.value);
        } else {
          setImages([]);
          setError(library.error);
        }
        if (board.ok) {
          setBlocks(board.value.blocks);
          blocksRef.current = board.value.blocks;
          const nextLayout = board.value.layout ?? "canvas";
          setLayout(nextLayout);
          layoutRef.current = nextLayout;
          dirty.current = false;
          setStatus("saved");
        } else {
          setStatus("error");
          setError(board.error);
        }
        setLoaded(true);
      } catch (e) {
        if (cancelled) return;
        setImages([]);
        setStatus("error");
        setError(
          e instanceof Error ? e.message : "Could not load the vision board",
        );
        setLoaded(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [boardScopeSlug]);

  // ── autosave ──────────────────────────────────────────────────────────────
  const writeBoard = useCallback(
    async (
      next: VisionBoardBlock[],
      scope: string | null = scopeRef.current ?? null,
      boardLayout: VisionBoardLayout = layoutRef.current,
    ) => {
      setStatus("saving");
      try {
        const result = await api().imagesBoardSave({
          blocks: next,
          layout: boardLayout,
          domainSlug: scope,
        });
        if (scopeRef.current !== scope) return;
        if (!result.ok) {
          setStatus("error");
          setError(result.error);
          return;
        }
        dirty.current = false;
        setStatus("saved");
        setError(null);
      } catch (e) {
        if (scopeRef.current !== scope) return;
        setStatus("error");
        setError(
          e instanceof Error ? e.message : "The vision board was not saved",
        );
      }
    },
    [],
  );

  const commitBlocks = useCallback(
    (next: VisionBoardBlock[]) => {
      setBlocks(next);
      blocksRef.current = next;
      dirty.current = true;
      setStatus("saving");
      if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
      saveTimer.current = window.setTimeout(() => {
        saveTimer.current = null;
        void writeBoard(blocksRef.current, scopeRef.current ?? null, layoutRef.current);
      }, AUTOSAVE_DELAY_MS);
    },
    [writeBoard],
  );

  const changeLayout = useCallback(
    (next: VisionBoardLayout) => {
      if (next === layoutRef.current) return;
      setLayout(next);
      layoutRef.current = next;
      commitBlocks(blocksRef.current);
    },
    [commitBlocks],
  );

  // A page that is left with a write still on the clock saves it rather than
  // dropping the last sentence the operator typed.
  useEffect(() => {
    return () => {
      if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
      if (dirty.current) {
        void api()
          .imagesBoardSave({
            blocks: blocksRef.current,
            layout: layoutRef.current,
            domainSlug: scopeRef.current ?? null,
          })
          .catch(() => undefined);
      }
    };
  }, []);

  // Ctrl/Cmd+S is the same write for the operator who asks anyway.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "s") {
        return;
      }
      if (!loaded) return;
      event.preventDefault();
      if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
      saveTimer.current = null;
      void writeBoard(blocksRef.current, scopeRef.current ?? null, layoutRef.current);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [loaded, writeBoard]);

  /** Pictures dropped or pasted into the document go into the library first. */
  const uploadFiles = useCallback(
    async (files: File[]): Promise<Asset[]> => {
      const list = files.filter(looksLikeImage);
      if (list.length === 0) return [];
      const saved: Asset[] = [];
      let lastError: string | null = null;
      for (const file of list) {
        try {
          const prepared = await prepareImageFile(file);
          const result = await api().assetsSave({
            bytes: prepared.bytes,
            mime: prepared.mime,
            name: prepared.name,
            width: prepared.width,
            height: prepared.height,
            areaSlugs: boardScopeSlug ? [boardScopeSlug] : [],
          });
          if (!result.ok) {
            lastError = result.error;
            continue;
          }
          saved.push(result.value);
        } catch (e) {
          lastError =
            e instanceof Error
              ? e.message
              : "That picture could not be added to the library";
        }
      }
      if (saved.length > 0) {
        setImages((prev) => [...(prev ?? []), ...saved]);
        setError(null);
      }
      if (lastError) setError(lastError);
      return saved;
    },
    [boardScopeSlug],
  );

  /**
   * Generate one vision image on the companion's endpoint; it is saved into the
   * Library by main and appended to this panel's picture list so the new image
   * block resolves to a blob URL straight away.
   */
  const generateImage = useCallback(
    async (
      input: VisionGenerateImageInput,
    ): Promise<Result<GeneratedVisionImage>> => {
      try {
        const result = await api().visionGenerateImage({
          prompt: input.prompt,
          size: input.size,
          model: input.model,
          domainSlug: boardScopeSlug,
        });
        if (!result.ok) return result;
        setImages((prev) => [...(prev ?? []), result.value.asset]);
        setError(null);
        return { ok: true, value: result.value };
      } catch (e) {
        return {
          ok: false,
          error:
            e instanceof Error
              ? e.message
              : "The image could not be generated.",
        };
      }
    },
    [boardScopeSlug],
  );

  return (
    <div className="vision-board-panel" data-testid="vision-board-panel">
      {error ? (
        <p
          className="images-studio__banner images-studio__banner--error"
          role="alert"
          data-testid="vision-board-error"
        >
          {error}
        </p>
      ) : null}
      {loaded ? (
        <VisionBoardEditor
          title={title}
          lead="Write the vision as blocks. Pictures come from the Images library — add one with Picture, or drop one straight into the document."
          blocks={blocks}
          layout={layout}
          onLayoutChange={changeLayout}
          images={images ?? []}
          urls={urls}
          missingImages={missing}
          status={status}
          onUploadFiles={uploadFiles}
          onGenerateImage={generateImage}
          onChange={commitBlocks}
        />
      ) : (
        <section className="vision-board" data-testid="vision-board-loading">
          <h2>{title}</h2>
          <p className="vision-board__empty">Loading the vision board…</p>
        </section>
      )}
    </div>
  );
}
