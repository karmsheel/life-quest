import { useEffect, useRef, useState } from "react";
import type { Asset } from "@lifequest/vault-core";
import { api } from "@/lib/ipc";

/**
 * The bytes of the library's images, as blob URLs the page can draw.
 *
 * The vault keeps an asset's bytes as files, and the renderer cannot point an
 * `<img>` at a vault path: that would be a filesystem read outside the bridge,
 * and the CSP allows `blob:` rather than `file:`. So each image-kind asset is
 * read through the same guarded IPC the rest of the vault uses and turned into
 * a blob URL once, keyed by the asset's id.
 *
 * Only `image` assets are read: a PDF, a video or a document is a card with a
 * kind badge, not something this page paints. A missing file is remembered so
 * the card can say so instead of waiting forever.
 *
 * The URL lives until the page unmounts. An asset removed from the library
 * leaves its URL behind for the life of the page — a few hundred kilobytes the
 * operator cannot see, and cheaper than revoking a URL a board block may still
 * be painting from while the removal lands.
 */
export type AssetUrls = {
  /** asset id → blob URL, for the pictures that could be read. */
  urls: Record<string, string>;
  /** asset id → true, for an index row whose file has gone. */
  missing: Record<string, true>;
};

export function useAssetUrls(assets: Asset[] | null): AssetUrls {
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [missing, setMissing] = useState<Record<string, true>>({});
  const started = useRef(new Set<string>());
  const live = useRef(new Set<string>());
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      for (const url of live.current) URL.revokeObjectURL(url);
      live.current.clear();
    };
  }, []);

  useEffect(() => {
    if (!assets) return;
    for (const asset of assets) {
      if (asset.kind !== "image") continue;
      if (started.current.has(asset.id)) continue;
      started.current.add(asset.id);
      void (async () => {
        let result;
        try {
          result = await api().assetsRead(asset.id);
        } catch {
          if (!mounted.current) return;
          setMissing((prev) => ({ ...prev, [asset.id]: true }));
          return;
        }
        if (!mounted.current) return;
        if (!result.ok) {
          setMissing((prev) => ({ ...prev, [asset.id]: true }));
          return;
        }
        const url = URL.createObjectURL(
          new Blob([result.value.bytes as BlobPart], { type: result.value.mime }),
        );
        live.current.add(url);
        setUrls((prev) => ({ ...prev, [asset.id]: url }));
      })();
    }
  }, [assets]);

  return { urls, missing };
}
