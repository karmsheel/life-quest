import "@/styles/images.css";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import type {
  Asset,
  Result,
  VisionBoardBlock,
  VisionBoardLayout,
} from "@lifequest/vault-core";
import { newBlockId } from "./block-id.ts";
import { looksLikeImage } from "./image-files.ts";

/** The three sizes the image endpoint accepts, as the UI offers them. */
export type VisionImageSize = "1024x1024" | "1536x1024" | "1024x1536";

/** What the Generate panel sends to the companion's image endpoint. */
export type VisionGenerateImageInput = {
  prompt: string;
  size: VisionImageSize;
  model?: string;
};

/** What the vault answers with: the stored Library asset and its caption. */
export type VisionGenerateImageResult = Result<{
  asset: Asset;
  revisedPrompt: string | null;
}>;

/** How the page reports the autosave of the document. */
export type BoardStatus = "idle" | "saving" | "saved" | "error";

const DEFAULT_GENERATE_MODEL = "gpt-image-1";

type FocusRequest = {
  blockId: string;
  /** Which bullet line, when the block holds several. */
  item?: number;
  /** Where the caret lands, defaulting to the end of the field. */
  caret?: number;
};

export type VisionBoardEditorProps = {
  /** The document's heading; the Vision page says "Vision board". */
  title?: string;
  /** One line under the heading, naming where pictures come from. */
  lead?: string;
  blocks: VisionBoardBlock[];
  /** How the board is drawn: a visual multi-column canvas or a linear document. */
  layout?: VisionBoardLayout;
  onLayoutChange?: (next: VisionBoardLayout) => void;
  /** The library's pictures, for image blocks and the picture picker. */
  images: Asset[];
  /** asset id → blob URL; a block whose picture has none is drawn as missing. */
  urls: Record<string, string>;
  missingImages: Record<string, true>;
  status: BoardStatus;
  /** Uploads the files and answers with the library rows that were stored. */
  onUploadFiles: (files: File[]) => Promise<Asset[]>;
  /**
   * Generates a picture on the companion's configured endpoint and returns
   * the Library asset it was saved as. When provided, the board shows a
   * **Generate** button beside **Picture**.
   */
  onGenerateImage?: (input: VisionGenerateImageInput) => Promise<VisionGenerateImageResult>;
  onChange: (next: VisionBoardBlock[]) => void;
};

function BlockButton({
  label,
  title,
  onClick,
  disabled,
  testId,
  children,
}: {
  label: string;
  title?: string;
  onClick: () => void;
  disabled?: boolean;
  testId: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className="vblock__control"
      aria-label={label}
      title={title ?? label}
      onClick={onClick}
      disabled={disabled}
      data-testid={testId}
    >
      {children}
    </button>
  );
}

/**
 * The vision document: a Notion-shaped stack of blocks, written beside the
 * picture library.
 *
 * The editor is deliberately a block list rather than a rich-text surface. Each
 * block is one of four things — prose, a heading, a list, a picture with its
 * caption — and the operations are the ones a person expects from a document:
 * Enter starts the next block, Backspace at the start of an empty block removes
 * it, a picture can be dropped or pasted straight into the text, and blocks can
 * be reordered.
 *
 * The document belongs to the page: this component holds only the interaction
 * state (which field has focus, whether the picture picker is up) and reports
 * every change through `onChange`. That keeps autosave, the vault, and the
 * errors in one place, and makes the editor a pure function of its props for the
 * rig.
 */
export function VisionBoardEditor({
  title = "The vision",
  lead = "Write it as blocks. Add pictures from the library beside this document, drop one in, or paste one into a text block.",
  blocks,
  layout = "canvas",
  onLayoutChange,
  images,
  urls,
  missingImages,
  status,
  onUploadFiles,
  onGenerateImage,
  onChange,
}: VisionBoardEditorProps) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const [generateOpen, setGenerateOpen] = useState(false);
  const [generatePrompt, setGeneratePrompt] = useState("");
  const [generateSize, setGenerateSize] = useState<VisionImageSize>("1024x1024");
  const [generateModel, setGenerateModel] = useState(DEFAULT_GENERATE_MODEL);
  const [generating, setGenerating] = useState(false);
  const [generateError, setGenerateError] = useState<string | null>(null);
  const [focusRequest, setFocusRequest] = useState<FocusRequest | null>(null);
  const blockRefs = useRef(new Map<string, HTMLDivElement | null>());
  const blocksRef = useRef(blocks);
  blocksRef.current = blocks;

  const imagesById = useMemo(() => {
    const map = new Map<string, Asset>();
    for (const image of images) map.set(image.id, image);
    return map;
  }, [images]);

  const statusLabel =
    status === "saving" ? "Saving…" : status === "error" ? "Not saved" : "Saved";

  // Focus after the render that created the field, never during the event that
  // asked for it: the new block does not exist in the DOM yet.
  useEffect(() => {
    if (!focusRequest) return;
    const root = blockRefs.current.get(focusRequest.blockId);
    if (!root) {
      setFocusRequest(null);
      return;
    }
    const target =
      focusRequest.item === undefined
        ? root.querySelector<HTMLElement>("[data-block-input]")
        : root.querySelector<HTMLInputElement>(
            `[data-bullet-index="${focusRequest.item}"]`,
          );
    if (target) {
      target.focus();
      if (target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement) {
        const at = focusRequest.caret ?? target.value.length;
        try {
          target.setSelectionRange(at, at);
        } catch {
          // Some input states (a file field, a number field) refuse selection.
        }
      }
    }
    setFocusRequest(null);
  }, [focusRequest, blocks]);

  const commit = useCallback(
    (next: VisionBoardBlock[]) => {
      blocksRef.current = next;
      onChange(next);
    },
    [onChange],
  );

  const indexOf = (id: string) => blocksRef.current.findIndex((b) => b.id === id);

  const patchBlock = useCallback(
    (id: string, patch: (block: VisionBoardBlock) => VisionBoardBlock) => {
      commit(blocksRef.current.map((b) => (b.id === id ? patch(b) : b)));
    },
    [commit],
  );

  const replaceBlock = useCallback(
    (id: string, next: VisionBoardBlock) => {
      commit(blocksRef.current.map((b) => (b.id === id ? next : b)));
    },
    [commit],
  );

  function toggleSpan(block: VisionBoardBlock) {
    const span = block.span === 2 ? 1 : 2;
    if (block.kind === "text" || block.kind === "bullets" || block.kind === "image") {
      replaceBlock(block.id, { ...block, span });
    }
  }

  function insertAfter(id: string, block: VisionBoardBlock) {
    const current = blocksRef.current;
    const index = current.findIndex((b) => b.id === id);
    const at = index < 0 ? current.length : index + 1;
    commit([...current.slice(0, at), block, ...current.slice(at)]);
    setFocusRequest({ blockId: block.id });
  }

  function removeBlock(id: string) {
    const current = blocksRef.current;
    const index = current.findIndex((b) => b.id === id);
    if (index < 0) return;
    const next = [...current.slice(0, index), ...current.slice(index + 1)];
    commit(next);
    const neighbour = next[index - 1] ?? next[index];
    if (neighbour) setFocusRequest({ blockId: neighbour.id });
  }

  function moveBlock(id: string, delta: -1 | 1) {
    const current = [...blocksRef.current];
    const index = current.findIndex((b) => b.id === id);
    const target = index + delta;
    if (index < 0 || target < 0 || target >= current.length) return;
    const [block] = current.splice(index, 1);
    current.splice(target, 0, block!);
    commit(current);
  }

  function addText() {
    const block: VisionBoardBlock = { id: newBlockId(), kind: "text", text: "" };
    commit([...blocksRef.current, block]);
    setFocusRequest({ blockId: block.id });
  }

  function addHeading() {
    const block: VisionBoardBlock = { id: newBlockId(), kind: "heading", text: "" };
    commit([...blocksRef.current, block]);
    setFocusRequest({ blockId: block.id });
  }

  function addBullets() {
    const block: VisionBoardBlock = {
      id: newBlockId(),
      kind: "bullets",
      items: [""],
    };
    commit([...blocksRef.current, block]);
    setFocusRequest({ blockId: block.id, item: 0 });
  }

  function addImage(image: Asset) {
    const block: VisionBoardBlock = {
      id: newBlockId(),
      kind: "image",
      imageId: image.id,
      caption: "",
    };
    commit([...blocksRef.current, block]);
    setPickerOpen(false);
  }

  async function uploadIntoDocument(files: File[], afterBlockId?: string) {
    const uploaded = await onUploadFiles(files);
    if (uploaded.length === 0) return;
    const current = blocksRef.current;
    const index = afterBlockId ? current.findIndex((b) => b.id === afterBlockId) : -1;
    const at = index < 0 ? current.length : index + 1;
    const added: VisionBoardBlock[] = uploaded.map((image) => ({
      id: newBlockId(),
      kind: "image",
      imageId: image.id,
      caption: "",
    }));
    commit([...current.slice(0, at), ...added, ...current.slice(at)]);
    setPickerOpen(false);
  }

  /**
   * Ask the companion's endpoint for one image, then insert the stored asset
   * as an image block. The panel stays open on a refusal so the sentence is
   * readable and a retry is one click; it closes and clears the prompt on a
   * success.
   */
  async function submitGenerate() {
    if (!onGenerateImage || generating) return;
    const prompt = generatePrompt.trim();
    if (!prompt) return;
    setGenerating(true);
    setGenerateError(null);
    try {
      const model = generateModel.trim();
      const result = await onGenerateImage({
        prompt,
        size: generateSize,
        ...(model ? { model } : {}),
      });
      if (!result.ok) {
        setGenerateError(result.error);
        return;
      }
      const block: VisionBoardBlock = {
        id: newBlockId(),
        kind: "image",
        imageId: result.value.asset.id,
        caption: result.value.revisedPrompt || prompt,
      };
      commit([...blocksRef.current, block]);
      setGeneratePrompt("");
      setGenerateOpen(false);
    } catch (error) {
      setGenerateError(
        error instanceof Error
          ? error.message
          : "The image could not be generated.",
      );
    } finally {
      setGenerating(false);
    }
  }

  function onDrop(event: DragEvent<HTMLDivElement>) {
    const files = Array.from(event.dataTransfer?.files ?? []).filter(looksLikeImage);
    if (files.length === 0) return;
    event.preventDefault();
    event.stopPropagation();
    void uploadIntoDocument(files);
  }

  function onPaste(
    event: ClipboardEvent<HTMLTextAreaElement | HTMLInputElement>,
    blockId: string,
  ) {
    const files = Array.from(event.clipboardData?.files ?? []).filter(looksLikeImage);
    if (files.length === 0) return;
    event.preventDefault();
    void uploadIntoDocument(files, blockId);
  }

  function onTextKeyDown(
    event: KeyboardEvent<HTMLTextAreaElement>,
    block: Extract<VisionBoardBlock, { kind: "text" }>,
  ) {
    const element = event.currentTarget;
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      const caret = element.selectionStart ?? block.text.length;
      const after = block.text.slice(caret);
      const nextBlock: VisionBoardBlock = {
        id: newBlockId(),
        kind: "text",
        text: after,
      };
      const index = indexOf(block.id);
      const current = blocksRef.current;
      if (index < 0) return;
      commit([
        ...current.slice(0, index),
        { ...block, text: block.text.slice(0, caret) },
        nextBlock,
        ...current.slice(index + 1),
      ]);
      setFocusRequest({ blockId: nextBlock.id, caret: 0 });
      return;
    }
    if (event.key === "Backspace" && element.selectionStart === 0 && element.selectionEnd === 0) {
      const index = indexOf(block.id);
      const previous = index > 0 ? blocksRef.current[index - 1] : undefined;
      if (block.text !== "" && previous?.kind === "text") {
        event.preventDefault();
        const caret = previous.text.length;
        const current = blocksRef.current;
        commit([
          ...current.slice(0, index - 1),
          { ...previous, text: previous.text + block.text },
          ...current.slice(index + 1),
        ]);
        setFocusRequest({ blockId: previous.id, caret });
        return;
      }
      event.preventDefault();
      removeBlock(block.id);
    }
  }

  function onHeadingKeyDown(
    event: KeyboardEvent<HTMLInputElement>,
    block: Extract<VisionBoardBlock, { kind: "heading" }>,
  ) {
    if (event.key === "Enter") {
      event.preventDefault();
      insertAfter(block.id, { id: newBlockId(), kind: "text", text: "" });
      return;
    }
    if (
      event.key === "Backspace" &&
      event.currentTarget.selectionStart === 0 &&
      event.currentTarget.selectionEnd === 0 &&
      block.text === ""
    ) {
      event.preventDefault();
      removeBlock(block.id);
    }
  }

  function onBulletKeyDown(
    event: KeyboardEvent<HTMLInputElement>,
    block: Extract<VisionBoardBlock, { kind: "bullets" }>,
    itemIndex: number,
  ) {
    if (event.key === "Enter") {
      event.preventDefault();
      const items = [...block.items];
      items.splice(itemIndex + 1, 0, "");
      replaceBlock(block.id, { ...block, items });
      setFocusRequest({ blockId: block.id, item: itemIndex + 1 });
      return;
    }
    if (
      event.key === "Backspace" &&
      event.currentTarget.selectionStart === 0 &&
      event.currentTarget.selectionEnd === 0 &&
      block.items[itemIndex] === ""
    ) {
      event.preventDefault();
      if (block.items.length > 1) {
        const items = block.items.filter((_, i) => i !== itemIndex);
        replaceBlock(block.id, { ...block, items });
        setFocusRequest({
          blockId: block.id,
          item: Math.max(0, itemIndex - 1),
        });
      } else {
        removeBlock(block.id);
      }
    }
  }

  function renderBlock(block: VisionBoardBlock, index: number) {
    const first = index === 0;
    const last = index === blocks.length - 1;
    const spanToggle =
      layout === "canvas" && block.kind !== "heading" ? (
        <BlockButton
          label={block.span === 2 ? "Compact tile" : "Expand tile"}
          onClick={() => toggleSpan(block)}
          testId="block-toggle-span"
        >
          {block.span === 2 ? "↔" : "⇔"}
        </BlockButton>
      ) : null;
    const controls = (
      <div className="vblock__controls" aria-label="Block controls">
        {spanToggle}
        <BlockButton
          label="Move block up"
          onClick={() => moveBlock(block.id, -1)}
          disabled={first}
          testId="block-move-up"
        >
          ↑
        </BlockButton>
        <BlockButton
          label="Move block down"
          onClick={() => moveBlock(block.id, 1)}
          disabled={last}
          testId="block-move-down"
        >
          ↓
        </BlockButton>
        <BlockButton
          label="Remove block"
          onClick={() => removeBlock(block.id)}
          testId="block-remove"
        >
          ×
        </BlockButton>
      </div>
    );

    if (block.kind === "heading") {
      return (
        <div
          key={block.id}
          className="vblock"
          data-kind="heading"
          data-span={block.span ?? 1}
          data-testid={`vblock-${block.id}`}
          ref={(el) => {
            blockRefs.current.set(block.id, el);
          }}
        >
          {controls}
          <input
            className="vblock__heading"
            data-block-input
            data-page-context="value"
            data-page-context-prefix="### "
            data-testid="block-heading"
            value={block.text}
            placeholder="Heading"
            aria-label="Heading block"
            onChange={(e) => replaceBlock(block.id, { ...block, text: e.target.value })}
            onKeyDown={(e) => onHeadingKeyDown(e, block)}
          />
        </div>
      );
    }

    if (block.kind === "text") {
      return (
        <div
          key={block.id}
          className="vblock"
          data-kind="text"
          data-span={block.span ?? 1}
          data-testid={`vblock-${block.id}`}
          ref={(el) => {
            blockRefs.current.set(block.id, el);
          }}
        >
          {controls}
          <textarea
            className="vblock__text"
            data-block-input
            data-page-context="value"
            data-testid="block-text"
            value={block.text}
            placeholder="Write…"
            aria-label="Text block"
            rows={1}
            onChange={(e) => replaceBlock(block.id, { ...block, text: e.target.value })}
            onKeyDown={(e) => onTextKeyDown(e, block)}
            onPaste={(e) => onPaste(e, block.id)}
          />
        </div>
      );
    }

    if (block.kind === "bullets") {
      return (
        <div
          key={block.id}
          className="vblock"
          data-kind="bullets"
          data-span={block.span ?? 1}
          data-testid={`vblock-${block.id}`}
          ref={(el) => {
            blockRefs.current.set(block.id, el);
          }}
        >
          {controls}
          <div className="vblock__bullets" role="list">
            {block.items.map((item, itemIndex) => (
              <div className="vblock__bullet" role="listitem" key={itemIndex}>
                <span className="vblock__bullet-dot" aria-hidden="true">
                  •
                </span>
                <input
                  className="vblock__bullet-input"
                  data-block-input={itemIndex === 0 ? true : undefined}
                  data-page-context="value"
                  data-page-context-prefix="- "
                  data-bullet-index={itemIndex}
                  data-testid="block-bullet"
                  value={item}
                  placeholder="List item"
                  aria-label={`Bullet ${itemIndex + 1}`}
                  onChange={(e) => {
                    const items = block.items.map((raw, i) =>
                      i === itemIndex ? e.target.value : raw,
                    );
                    replaceBlock(block.id, { ...block, items });
                  }}
                  onKeyDown={(e) => onBulletKeyDown(e, block, itemIndex)}
                  onPaste={(e) => onPaste(e, block.id)}
                />
              </div>
            ))}
          </div>
        </div>
      );
    }

    const image = imagesById.get(block.imageId);
    const url = image ? urls[image.id] : undefined;
    const gone = !image || (image ? Boolean(missingImages[image.id]) : true);
    return (
      <div
        key={block.id}
        className="vblock"
        data-kind="image"
        data-span={block.span ?? 1}
        data-testid={`vblock-${block.id}`}
      >
        {controls}
        {url ? (
          <img
            className="vblock__image"
            src={url}
            alt={block.caption || image?.name || "Picture in the vision document"}
            width={image?.width ?? undefined}
            height={image?.height ?? undefined}
          />
        ) : (
          <p className="vblock__image-missing" data-testid="block-image-missing">
            {gone
              ? "This picture is no longer in the library."
              : "Loading picture…"}
          </p>
        )}
        <input
          className="vblock__caption"
          data-page-context="value"
          data-page-context-prefix="Caption: "
          data-testid="block-image-caption"
          value={block.caption}
          placeholder="Add a caption"
          aria-label="Picture caption"
          onChange={(e) =>
            replaceBlock(block.id, { ...block, caption: e.target.value })
          }
        />
      </div>
    );
  }

  return (
    <section
      className="vision-board"
      aria-labelledby="vision-board-heading"
      data-testid="vision-board"
      data-layout={layout}
      onDragOver={(e) => {
        if (e.dataTransfer?.types.includes("Files")) e.preventDefault();
      }}
      onDrop={onDrop}
    >
      <header className="vision-board__header">
        <div className="vision-board__head-row">
          <div className="vision-board__heading">
            <h2 id="vision-board-heading">{title}</h2>
            <span
              className="vision-board__status"
              data-testid="vision-board-status"
              data-status={status}
            >
              {statusLabel}
            </span>
          </div>
          <div
            className="vision-board__mode-switch"
            role="group"
            aria-label="Board layout"
            data-testid="vision-board-layout"
          >
            <button
              type="button"
              className="vision-board__mode-btn"
              aria-pressed={layout === "canvas"}
              data-testid="vision-board-mode-canvas"
              onClick={() => onLayoutChange?.("canvas")}
            >
              Canvas
            </button>
            <button
              type="button"
              className="vision-board__mode-btn"
              aria-pressed={layout === "document"}
              data-testid="vision-board-mode-document"
              onClick={() => onLayoutChange?.("document")}
            >
              Document
            </button>
          </div>
        </div>
        <p className="vision-board__lead">{lead}</p>
      </header>

      {blocks.length === 0 ? (
        <p className="vision-board__empty" data-testid="vision-board-empty">
          The document is empty. Start with a text block, or add a picture.
        </p>
      ) : (
        <div
          className={
            layout === "canvas"
              ? "vision-board__blocks vision-board__blocks--canvas"
              : "vision-board__blocks"
          }
        >
          {blocks.map((block, index) => renderBlock(block, index))}
        </div>
      )}

      <div className="vision-board__add" role="toolbar" aria-label="Add a block">
        <span className="vision-board__add-label">Add</span>
        <button
          type="button"
          className="vision-board__add-button"
          data-testid="board-add-text"
          onClick={addText}
        >
          Text
        </button>
        <button
          type="button"
          className="vision-board__add-button"
          data-testid="board-add-heading"
          onClick={addHeading}
        >
          Heading
        </button>
        <button
          type="button"
          className="vision-board__add-button"
          data-testid="board-add-bullets"
          onClick={addBullets}
        >
          Bullets
        </button>
        <button
          type="button"
          className="vision-board__add-button"
          data-testid="board-add-image"
          onClick={() => {
            setGenerateOpen(false);
            setPickerOpen(true);
          }}
        >
          Picture
        </button>
        {onGenerateImage ? (
          <button
            type="button"
            className="vision-board__add-button"
            data-testid="board-generate-image"
            aria-expanded={generateOpen}
            onClick={() => {
              setPickerOpen(false);
              setGenerateError(null);
              setGenerateOpen(true);
            }}
          >
            Generate
          </button>
        ) : null}
      </div>

      {generateOpen && onGenerateImage ? (
        <div
          className="vision-board__generate"
          role="dialog"
          aria-label="Generate a vision image"
          data-testid="vision-generate-panel"
        >
          <div className="vision-board__generate-head">
            <strong>Generate a vision image</strong>
            <button
              type="button"
              className="vision-board__generate-close"
              data-testid="vision-generate-close"
              onClick={() => setGenerateOpen(false)}
            >
              Close
            </button>
          </div>
          <textarea
            className="vision-board__generate-prompt"
            data-testid="vision-generate-prompt"
            value={generatePrompt}
            placeholder="Describe the scene, feeling, or future moment you want to visualize…"
            aria-label="Image prompt"
            rows={3}
            disabled={generating}
            onChange={(e) => setGeneratePrompt(e.target.value)}
          />
          <div className="vision-board__generate-row">
            <label className="vision-board__generate-field">
              <span className="vision-board__generate-label">Size</span>
              <select
                className="vision-board__generate-select"
                data-testid="vision-generate-size"
                aria-label="Image size"
                value={generateSize}
                disabled={generating}
                onChange={(e) =>
                  setGenerateSize(e.target.value as VisionImageSize)
                }
              >
                <option value="1024x1024">Square 1024×1024</option>
                <option value="1536x1024">Landscape 1536×1024</option>
                <option value="1024x1536">Portrait 1024×1536</option>
              </select>
            </label>
            <label className="vision-board__generate-field">
              <span className="vision-board__generate-label">Model</span>
              <input
                className="vision-board__generate-model"
                data-testid="vision-generate-model"
                aria-label="Image model"
                value={generateModel}
                placeholder="gpt-image-1"
                disabled={generating}
                onChange={(e) => setGenerateModel(e.target.value)}
              />
            </label>
          </div>
          {generateError ? (
            <p
              className="vision-board__generate-error"
              role="alert"
              data-testid="vision-generate-error"
            >
              {generateError}
            </p>
          ) : null}
          <div className="vision-board__generate-actions">
            <button
              type="button"
              className="vision-board__generate-submit"
              data-testid="vision-generate-submit"
              disabled={!generatePrompt.trim() || generating}
              onClick={() => void submitGenerate()}
            >
              {generating ? "Generating…" : "Generate & add"}
            </button>
          </div>
        </div>
      ) : null}

      {pickerOpen ? (
        <div
          className="vision-board__picker"
          role="dialog"
          aria-label="Add a picture"
          data-testid="image-picker"
        >
          <div className="vision-board__picker-head">
            <strong>Add a picture</strong>
            <button
              type="button"
              className="vision-board__picker-close"
              data-testid="image-picker-close"
              onClick={() => setPickerOpen(false)}
            >
              Close
            </button>
          </div>
          {images.length === 0 ? (
            <p className="vision-board__picker-empty">
              Upload a picture from the library first.
            </p>
          ) : (
            <div className="vision-board__picker-grid">
              {images.map((image) => (
                <button
                  key={image.id}
                  type="button"
                  className="vision-board__picker-option"
                  data-testid={`picker-image-${image.id}`}
                  onClick={() => addImage(image)}
                >
                  {urls[image.id] ? (
                    <img src={urls[image.id]} alt="" />
                  ) : (
                    <span>{image.name}</span>
                  )}
                </button>
              ))}
            </div>
          )}
        </div>
      ) : null}
    </section>
  );
}
