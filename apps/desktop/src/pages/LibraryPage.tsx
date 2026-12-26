import "@/styles/images.css";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
} from "react";
import { Link } from "react-router-dom";
import type { Asset } from "@lifequest/vault-core";
import { isAreaLive } from "@lifequest/vault-core/pure";
import { Button } from "@/components/ui/Button";
import { useConfirm } from "@/components/ui/useConfirm";
import {
  assetKindLabel,
  formatAssetBytes,
  prepareAssetFile,
} from "@/components/library/asset-files";
import { useAssetUrls } from "@/components/library/useAssetUrls";
import { WingEyebrow } from "@/components/shell/WingEyebrow";
import { api } from "@/lib/ipc";
import { useVault } from "@/state/VaultProvider";

/** How long an inline edit waits before it is written to the store. */
const EDIT_DELAY_MS = 700;

type KindTab = "all" | "image" | "pdf" | "document" | "link" | "other";

/**
 * The kind a card belongs to under the tabs.
 *
 * `Documents` is the `document` kind alone; everything that is not a picture,
 * a PDF, a document or a link — a video, a recording, an archive the store
 * could not classify — is `other`, so a tab never hides an asset with no home.
 */
function tabOf(asset: Asset): KindTab {
  if (asset.kind === "image") return "image";
  if (asset.kind === "pdf") return "pdf";
  if (asset.kind === "document") return "document";
  if (asset.kind === "link") return "link";
  return "other";
}

const TABS: Array<{ id: KindTab; label: string }> = [
  { id: "all", label: "All" },
  { id: "image", label: "Images" },
  { id: "pdf", label: "PDFs" },
  { id: "document", label: "Documents" },
  { id: "link", label: "Links" },
  { id: "other", label: "Other" },
];

/**
 * Home → Library: the vault's one asset store.
 *
 * Pictures, PDFs, documents, video, recordings and links all live here, tagged
 * with the areas they belong to and the operator's own labels. Uploads accept
 * any file — the vault sniffs the bytes, refuses active content and decides the
 * kind — and a link is added with a URL rather than bytes. The vision board on
 * the Vision page reads the same store, so a picture captioned here is a
 * picture it can cite.
 *
 * Removing an asset asks first, and the store refuses while another record
 * still cites it: the refusal names the record, so the operator knows what to
 * change instead of being told "in use" by a machine that knows more than it
 * says.
 */
export default function LibraryPage() {
  const { ask, dialog } = useConfirm();
  const { snapshot } = useVault();
  const [assets, setAssets] = useState<Asset[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<KindTab>("all");
  const [area, setArea] = useState<string>("all");
  const [tag, setTag] = useState<string>("all");
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState("");
  const [linkName, setLinkName] = useState("");

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const dragDepth = useRef(0);
  const assetsRef = useRef<Asset[] | null>(null);
  assetsRef.current = assets;
  const editTimers = useRef(new Map<string, number>());

  const { urls, missing } = useAssetUrls(assets);

  // ── the store, once ───────────────────────────────────────────────────────
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const result = await api().assetsList();
        if (cancelled) return;
        if (result.ok) {
          setAssets(result.value);
        } else {
          setAssets([]);
          setError(result.error);
        }
      } catch (e) {
        if (cancelled) return;
        setAssets([]);
        setError(e instanceof Error ? e.message : "Could not load the library");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    return () => {
      for (const timer of editTimers.current.values()) {
        window.clearTimeout(timer);
      }
      editTimers.current.clear();
    };
  }, []);

  // The live areas the operator can tag an asset with. A locked and archived
  // area is not live, so it is never offered as a home for something new.
  const areas = useMemo(
    () =>
      (snapshot?.domains ?? [])
        .filter((domain) => isAreaLive(domain))
        .map((domain) => ({ slug: domain.slug, name: domain.meta.name })),
    [snapshot],
  );
  const areaNames = useMemo(() => {
    const map = new Map<string, string>();
    for (const entry of areas) map.set(entry.slug, entry.name);
    return map;
  }, [areas]);

  const counts = useMemo(() => {
    const base: Record<KindTab, number> = {
      all: assets?.length ?? 0,
      image: 0,
      pdf: 0,
      document: 0,
      link: 0,
      other: 0,
    };
    for (const asset of assets ?? []) base[tabOf(asset)] += 1;
    return base;
  }, [assets]);

  const tags = useMemo(() => {
    const seen = new Set<string>();
    for (const asset of assets ?? []) for (const entry of asset.tags) seen.add(entry);
    return [...seen].sort();
  }, [assets]);

  const visible = useMemo(() => {
    return (assets ?? []).filter((asset) => {
      if (tab !== "all" && tabOf(asset) !== tab) return false;
      if (area === "vault") {
        if (asset.areaSlugs.length > 0) return false;
      } else if (area !== "all") {
        if (!asset.areaSlugs.includes(area)) return false;
      }
      if (tag !== "all" && !asset.tags.includes(tag)) return false;
      return true;
    });
  }, [assets, tab, area, tag]);

  // ── uploads ──────────────────────────────────────────────────────────────
  const uploadFiles = useCallback(async (files: File[]): Promise<Asset[]> => {
    if (files.length === 0) return [];
    setUploading(true);
    setError(null);
    setNotice(null);
    const saved: Asset[] = [];
    let lastError: string | null = null;
    for (const file of files) {
      try {
        const prepared = await prepareAssetFile(file);
        const result = await api().assetsSave({
          bytes: prepared.bytes,
          mime: prepared.mime,
          name: prepared.name,
          width: prepared.width,
          height: prepared.height,
        });
        if (!result.ok) {
          lastError = result.error;
          continue;
        }
        saved.push(result.value);
      } catch (e) {
        lastError = e instanceof Error ? e.message : "That file could not be uploaded";
      }
    }
    if (saved.length > 0) {
      setAssets((prev) => [...(prev ?? []), ...saved]);
      setNotice(
        saved.length === 1
          ? `"${saved[0]!.name}" added to the library.`
          : `${saved.length} files added to the library.`,
      );
    }
    if (lastError) setError(lastError);
    setUploading(false);
    return saved;
  }, []);

  function onPickFiles(files: FileList | null) {
    if (!files || files.length === 0) return;
    void uploadFiles(Array.from(files));
  }

  async function addLink() {
    const url = linkUrl.trim();
    if (!url) {
      setError("A link needs a URL.");
      return;
    }
    setError(null);
    try {
      const result = await api().assetsSave({
        url,
        ...(linkName.trim() ? { name: linkName.trim() } : {}),
      });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setAssets((prev) => [...(prev ?? []), result.value]);
      setLinkOpen(false);
      setLinkUrl("");
      setLinkName("");
      setNotice(`"${result.value.name}" added to the library.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "That link could not be saved");
    }
  }

  // ── inline edits ─────────────────────────────────────────────────────────
  function replaceAsset(next: Asset) {
    setAssets((prev) =>
      prev ? prev.map((asset) => (asset.id === next.id ? next : asset)) : prev,
    );
  }

  function patchLocal(id: string, patch: Partial<Asset>) {
    setAssets((prev) =>
      prev ? prev.map((asset) => (asset.id === id ? { ...asset, ...patch } : asset)) : prev,
    );
  }

  /** Queue one debounced write for an asset, replacing any pending one. */
  function queueWrite(
    id: string,
    input: { caption?: string; tags?: string[] },
  ) {
    const existing = editTimers.current.get(id);
    if (existing !== undefined) window.clearTimeout(existing);
    const timer = window.setTimeout(() => {
      editTimers.current.delete(id);
      void api()
        .assetsUpdate(id, input)
        .then((result) => {
          if (!result.ok) setError(result.error);
        })
        .catch((e: unknown) => {
          setError(e instanceof Error ? e.message : "That change was not saved");
        });
    }, EDIT_DELAY_MS);
    editTimers.current.set(id, timer);
  }

  function setCaption(id: string, caption: string) {
    patchLocal(id, { caption });
    queueWrite(id, { caption });
  }

  function setTags(id: string, raw: string) {
    const tagsNext = raw
      .split(",")
      .map((entry) => entry.trim().toLowerCase())
      .filter(Boolean);
    patchLocal(id, { tags: tagsNext });
    queueWrite(id, { tags: tagsNext });
  }

  async function tagArea(id: string, slug: string) {
    if (!slug) return;
    try {
      const result = await api().assetsLinkArea(id, slug);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      replaceAsset(result.value);
    } catch (e) {
      setError(e instanceof Error ? e.message : "That area was not linked");
    }
  }

  function removeAsset(asset: Asset) {
    ask({
      title: "Remove this asset?",
      message: `"${asset.name}" will be removed from the vault. A record that still cites it will refuse the removal.`,
      confirmLabel: "Remove asset",
      destructive: true,
      run: () => {
        void (async () => {
          const result = await api().assetsDelete(asset.id);
          if (!result.ok) {
            setError(result.error);
            return;
          }
          setAssets((prev) => (prev ? prev.filter((entry) => entry.id !== asset.id) : prev));
          setNotice(`"${asset.name}" removed from the library.`);
        })();
      },
    });
  }

  // ── dropping files anywhere on the page ──────────────────────────────────
  function onDragEnter(event: DragEvent<HTMLDivElement>) {
    if (!event.dataTransfer?.types.includes("Files")) return;
    dragDepth.current += 1;
    setDragging(true);
  }

  function onDragLeave(event: DragEvent<HTMLDivElement>) {
    if (!event.dataTransfer?.types.includes("Files")) return;
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDragging(false);
  }

  function onDrop(event: DragEvent<HTMLDivElement>) {
    const files = Array.from(event.dataTransfer?.files ?? []);
    dragDepth.current = 0;
    setDragging(false);
    if (files.length === 0) return;
    event.preventDefault();
    void uploadFiles(files);
  }

  const total = assets?.length ?? 0;
  const ready = assets !== null;

  return (
    <>
      <div
        className={`images-studio${dragging ? " images-studio--dragging" : ""}`}
        data-testid="library-studio"
        onDragEnter={onDragEnter}
        onDragLeave={onDragLeave}
        onDragOver={(event) => {
          if (event.dataTransfer?.types.includes("Files")) event.preventDefault();
        }}
        onDrop={onDrop}
      >
        <header className="images-studio__header">
          <WingEyebrow page="Library" />
          <h1 className="images-studio__title">Library</h1>
          <p className="images-studio__lead">
            Everything the vault keeps: pictures, PDFs, documents, video,
            recordings and links, tagged with the areas they belong to. The
            vision board on the Vision page reads the same pictures.
          </p>
          <p className="images-studio__crosslink">
            <Link to="/vision">Open the Vision page</Link> to write the vision
            board.
          </p>
        </header>

        {error ? (
          <p
            className="images-studio__banner images-studio__banner--error"
            role="alert"
            data-testid="library-error"
          >
            {error}
          </p>
        ) : null}
        {notice ? (
          <p className="images-studio__banner" role="status" data-testid="library-notice">
            {notice}
          </p>
        ) : null}

        <section
          className="images-library"
          aria-labelledby="library-heading"
          data-testid="library"
        >
          <div className="images-library__head">
            <h2 id="library-heading">Library</h2>
            <span className="images-library__count" data-testid="library-count">
              {total}
            </span>
            <Button
              variant="primary"
              className="images-library__upload"
              data-testid="library-upload-button"
              onClick={() => fileInputRef.current?.click()}
              disabled={uploading}
            >
              {uploading ? "Uploading…" : "Upload files"}
            </Button>
            <Button
              variant="outline"
              data-testid="library-link-button"
              onClick={() => setLinkOpen((open) => !open)}
            >
              Add link
            </Button>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              hidden
              data-testid="library-file-input"
              onChange={(event) => {
                onPickFiles(event.target.files);
                event.target.value = "";
              }}
            />
          </div>

          {linkOpen ? (
            <form
              className="library-link-form"
              data-testid="library-link-form"
              onSubmit={(event) => {
                event.preventDefault();
                void addLink();
              }}
            >
              <input
                className="library-link-form__url"
                data-testid="library-link-url"
                type="url"
                value={linkUrl}
                placeholder="https://example.com"
                aria-label="Link URL"
                onChange={(event) => setLinkUrl(event.target.value)}
              />
              <input
                className="library-link-form__name"
                data-testid="library-link-name"
                type="text"
                value={linkName}
                placeholder="Name (optional)"
                aria-label="Link name"
                onChange={(event) => setLinkName(event.target.value)}
              />
              <Button variant="primary" type="submit" data-testid="library-link-save">
                Save link
              </Button>
              <button
                type="button"
                className="image-card__action image-card__action--quiet"
                data-testid="library-link-cancel"
                onClick={() => {
                  setLinkOpen(false);
                  setLinkUrl("");
                  setLinkName("");
                }}
              >
                Cancel
              </button>
            </form>
          ) : null}

          <div className="library-filters">
            <div className="library-filters__tabs" role="tablist" aria-label="Filter by kind">
              {TABS.map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  role="tab"
                  aria-selected={tab === entry.id}
                  className="library-filters__tab"
                  data-testid={`library-tab-${entry.id}`}
                  data-active={tab === entry.id}
                  onClick={() => setTab(entry.id)}
                >
                  {entry.label}
                  <span className="library-filters__tab-count">{counts[entry.id]}</span>
                </button>
              ))}
            </div>

            <label className="library-filters__field">
              <span>Area</span>
              <select
                data-testid="library-area-filter"
                value={area}
                onChange={(event) => setArea(event.target.value)}
              >
                <option value="all">All</option>
                <option value="vault">Vault</option>
                {areas.map((entry) => (
                  <option key={entry.slug} value={entry.slug}>
                    {entry.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="library-filters__field">
              <span>Tag</span>
              <select
                data-testid="library-tag-filter"
                value={tag}
                onChange={(event) => setTag(event.target.value)}
              >
                <option value="all">All</option>
                {tags.map((entry) => (
                  <option key={entry} value={entry}>
                    {entry}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <p className="images-library__hint">
            Drag files anywhere on this page, or use Upload. The vision board
            reads the pictures here.
          </p>

          {!ready ? (
            <p className="images-library__empty" data-testid="library-loading">
              Loading the library…
            </p>
          ) : visible.length === 0 ? (
            <div className="images-library__empty" data-testid="library-empty">
              <p className="images-library__empty-title">
                {total === 0 ? "Nothing here yet." : "Nothing matches these filters."}
              </p>
              <p className="images-library__empty-hint">
                {total === 0
                  ? "Upload a file, or add a link, to start the library."
                  : "Clear the area or tag filter to see the rest."}
              </p>
            </div>
          ) : (
            <ul className="images-library__grid" data-testid="library-grid">
              {visible.map((asset) => (
                <li
                  className="image-card"
                  key={asset.id}
                  data-testid={`library-card-${asset.id}`}
                  data-kind={asset.kind}
                >
                  {asset.kind === "image" ? (
                    <div className="image-card__preview">
                      {urls[asset.id] ? (
                        <img
                          src={urls[asset.id]}
                          alt={asset.caption || asset.name}
                          loading="lazy"
                          width={asset.width ?? undefined}
                          height={asset.height ?? undefined}
                        />
                      ) : (
                        <span className="image-card__waiting">
                          {missing[asset.id] ? "Missing from the vault" : "Loading…"}
                        </span>
                      )}
                    </div>
                  ) : (
                    <div className="image-card__file" data-testid={`library-file-${asset.id}`}>
                      <span className="image-card__badge">{assetKindLabel(asset.kind)}</span>
                      {asset.kind === "link" && asset.url ? (
                        <a
                          className="image-card__link"
                          href={asset.url}
                          target="_blank"
                          rel="noreferrer noopener"
                        >
                          {asset.url}
                        </a>
                      ) : (
                        <span className="image-card__filename">{asset.name}</span>
                      )}
                      {asset.kind !== "link" ? (
                        <span className="image-card__filesize">
                          {formatAssetBytes(asset.bytes)}
                        </span>
                      ) : null}
                    </div>
                  )}

                  <div className="image-card__body">
                    <input
                      className="image-card__caption"
                      data-testid={`library-caption-${asset.id}`}
                      value={asset.caption}
                      placeholder="Add a caption"
                      aria-label={`Caption for ${asset.name}`}
                      onChange={(event) => setCaption(asset.id, event.target.value)}
                    />
                    <p className="image-card__meta">
                      {asset.name}
                      {asset.kind !== "link" ? ` · ${formatAssetBytes(asset.bytes)}` : ""}
                    </p>
                    <div className="image-card__fields">
                      <label className="image-card__field">
                        <span>Area</span>
                        <select
                          data-testid={`library-area-${asset.id}`}
                          value={asset.areaSlugs[0] ?? ""}
                          onChange={(event) => void tagArea(asset.id, event.target.value)}
                        >
                          <option value="">Vault</option>
                          {asset.areaSlugs.map((slug) => (
                            <option key={slug} value={slug}>
                              {areaNames.get(slug) ?? slug}
                            </option>
                          ))}
                          {areas
                            .filter((entry) => !asset.areaSlugs.includes(entry.slug))
                            .map((entry) => (
                              <option key={entry.slug} value={entry.slug}>
                                {entry.name}
                              </option>
                            ))}
                        </select>
                      </label>
                      <label className="image-card__field">
                        <span>Tags</span>
                        <input
                          type="text"
                          data-testid={`library-tags-${asset.id}`}
                          defaultValue={asset.tags.join(", ")}
                          placeholder="tag, tag"
                          aria-label={`Tags for ${asset.name}`}
                          onBlur={(event) => setTags(asset.id, event.target.value)}
                          onKeyDown={(event) => {
                            if (event.key === "Enter") {
                              event.currentTarget.blur();
                            }
                          }}
                        />
                      </label>
                    </div>
                    <div className="image-card__actions">
                      <button
                        type="button"
                        className="image-card__action image-card__action--quiet"
                        onClick={() => removeAsset(asset)}
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {dragging ? (
        <div className="images-studio__drop" data-testid="library-drop-overlay" aria-hidden="true">
          Drop files to add them to the library
        </div>
      ) : null}

      {dialog}
    </>
  );
}
