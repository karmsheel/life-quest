import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import type { Asset } from "@lifequest/vault-core";
import { api } from "@/lib/ipc";
import { useLiveData } from "@/state/LiveDataProvider";
import { useVault } from "@/state/VaultProvider";
import { BuiltInBadge } from "@/components/home/BuiltInBadge";

/**
 * The Library on the Dashboard.
 *
 * WHAT THIS CARD IS FOR: the operator should be able to answer "what does my
 * vault actually keep?" without leaving the board. So it names the store by
 * kind with counts, and shows the newest few files with the areas they belong
 * to — the same three facts the Library page's tabs and area filter give, in one
 * cell.
 *
 * TEXT ONLY, ON PURPOSE. A dashboard card that drew thumbnails would read bytes
 * for every card on every render (the board redraws on every vault revision) and
 * turn an overview into a gallery. The pictures are one press away at `/library`,
 * which is the card's own link.
 *
 * The counts follow the Library page's own grouping — `Images`, `PDFs`,
 * `Documents`, `Links`, `Other` — so a number here and a tab count there never
 * disagree. Video and audio fall under `Other` for the same reason they do
 * there: the tab list has no separate home for them.
 */

const KIND_ORDER = ["image", "pdf", "document", "link", "other"] as const;
type CountKind = (typeof KIND_ORDER)[number];

const KIND_LABELS: Record<CountKind, { one: string; many: string }> = {
  image: { one: "Image", many: "Images" },
  pdf: { one: "PDF", many: "PDFs" },
  document: { one: "Document", many: "Documents" },
  link: { one: "Link", many: "Links" },
  other: { one: "Other file", many: "Other" },
};

/** How many of the newest files the card names. */
const NEWEST = 5;

/** The Library page's grouping, restated so the two counts cannot drift apart. */
function countKindOf(asset: Asset): CountKind {
  if (asset.kind === "image") return "image";
  if (asset.kind === "pdf") return "pdf";
  if (asset.kind === "document") return "document";
  if (asset.kind === "link") return "link";
  return "other";
}

function formatWhen(iso: string): string {
  const at = Date.parse(iso);
  if (Number.isNaN(at)) return "";
  try {
    return new Date(at).toLocaleDateString(undefined, { dateStyle: "medium" });
  } catch {
    return "";
  }
}

export function LibraryStoreCard() {
  const live = useLiveData();
  const { snapshot, reloadGeneration } = useVault();
  const [assets, setAssets] = useState<Asset[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    void (async () => {
      let next: Asset[] | null = null;
      try {
        const result = await api().assetsList();
        next = result.ok ? result.value : null;
      } catch {
        // No bridge (a harness page, or a window before preload): the card draws
        // its shell and says it could not read the store, rather than breaking
        // the board.
        next = null;
      }
      if (!alive) return;
      setAssets(next);
      setFailed(next === null);
    })();
    return () => {
      alive = false;
    };
  }, [live, reloadGeneration]);

  const areaNames = useMemo(() => {
    const names = new Map<string, string>();
    for (const domain of snapshot?.domains ?? []) names.set(domain.slug, domain.meta.name);
    return names;
  }, [snapshot]);

  const counts = useMemo(() => {
    const base: Record<CountKind, number> = { image: 0, pdf: 0, document: 0, link: 0, other: 0 };
    for (const asset of assets ?? []) base[countKindOf(asset)] += 1;
    return base;
  }, [assets]);

  const newest = useMemo(
    () =>
      [...(assets ?? [])]
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.name.localeCompare(b.name))
        .slice(0, NEWEST),
    [assets],
  );

  const total = assets?.length ?? 0;

  return (
    <section className="home-card" data-testid="library-store-card">
      <h2 className="home-card__title">
        Library
        <BuiltInBadge />
      </h2>

      {failed ? (
        <p className="muted home-card__empty" data-testid="library-store-error">
          The store could not be read.
        </p>
      ) : assets === null ? (
        <p className="muted home-card__empty" data-testid="library-store-loading">
          Reading the library…
        </p>
      ) : total === 0 ? (
        <p className="muted home-card__empty" data-testid="library-store-empty">
          Nothing in the library yet.
        </p>
      ) : (
        <>
          <ul className="home-activity-list" data-testid="library-store-counts">
            {KIND_ORDER.map((kind) => (
              <li
                key={kind}
                className="home-activity-row"
                data-kind={kind}
                data-testid={`library-store-count-${kind}`}
              >
                <span className="home-activity-row__summary">
                  {KIND_LABELS[kind].many}
                </span>
                <span className="home-activity-row__meta">
                  <span className="home-activity-row__type">{counts[kind]}</span>
                </span>
              </li>
            ))}
          </ul>

          <ul className="home-activity-list" data-testid="library-store-newest">
            {newest.map((asset) => (
              <li
                key={asset.id}
                className="home-activity-row"
                data-kind={asset.kind}
                data-testid={`library-store-row-${asset.id}`}
              >
                <span className="home-activity-row__summary">{asset.name}</span>
                <span className="home-activity-row__meta">
                  <span className="home-activity-row__type" data-testid="library-store-areas">
                    {asset.areaSlugs.length === 0
                      ? "Vault"
                      : asset.areaSlugs
                          .map((slug) => areaNames.get(slug) ?? slug)
                          .join(" · ")}
                  </span>
                  {asset.createdAt ? (
                    <time className="home-activity-row__when muted" dateTime={asset.createdAt}>
                      {formatWhen(asset.createdAt)}
                    </time>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}

      <Link to="/library" className="home-card__more" data-testid="library-store-open">
        Open the Library →
      </Link>
    </section>
  );
}
