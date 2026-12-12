import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/ipc";

/**
 * The pictures behind a database's `file` cells, as blob URLs the table can
 * draw.
 *
 * A `file` cell holds a path (`domains/<slug>/data/files/<folder>/<name>`); the
 * renderer cannot point an `<img>` at it — that would be a filesystem read
 * outside the bridge, and the CSP allows `blob:`, not `file:`. So each picture
 * comes back through the same guarded door as the picture library
 * (`readImage` stays closed to database files; this is its own channel) and
 * becomes a blob URL once, keyed by the stored path.
 *
 * Two things make this safe for a table that never paginates — a 314-row table
 * mounts 314 cells at once:
 *
 *  1. Nothing is read until a cell is actually in view inside the table's own
 *     scroll box, so opening the page reads the dozen pictures the operator can
 *     see, not all of them.
 *  2. At most `MAX_IN_FLIGHT` reads are open at a time, so scrolling fast down a
 *     long table queues work instead of opening a guarded read and a main-process
 *     decode per row in the same instant.
 *
 * What comes back is main's own resize (`db:fileThumb`), a few kilobytes — never
 * the original, which may be 25 MB. A read that fails for any reason (a file
 * deleted from the vault, a PDF, bytes `nativeImage` cannot decode) simply never
 * produces a URL, and the cell draws the plain path it always did.
 *
 * The URLs live until the page unmounts, as the image library's do: a few
 * hundred kilobytes the operator cannot see, and cheaper than revoking a URL a
 * cell may still be painting from.
 */

/** The edge main resizes to. The cell paints 64px, so this covers a 2x screen
 * without pulling anything like the original across the bridge. */
export const FILE_THUMB_EDGE = 128;

/** Reads open at once. */
const MAX_IN_FLIGHT = 4;

export type FileThumbs = {
  /** The blob URL for one stored picture, or undefined while loading/failed. */
  urlFor: (relPath: string) => string | undefined;
  /**
   * Watch one cell. Returns the unwatch, which the caller runs on unmount.
   * Only an observed cell that comes into view is ever read.
   */
  observe: (el: Element, relPath: string) => () => void;
};

type Queued = { slug: string; relPath: string };

type Store = {
  observe: (el: Element, relPath: string) => () => void;
  setSlug: (slug: string) => void;
  activate: () => void;
  dispose: () => void;
};

/**
 * The machinery behind the hook, kept out of React state on purpose: a scroll
 * event must be able to enqueue a path without re-rendering the table.
 */
function createStore(
  onUrl: (relPath: string, url: string) => void,
  onReset: () => void,
): Store {
  let slug = "";
  let disposed = false;
  let inflight = 0;
  let observer: IntersectionObserver | null = null;
  const started = new Set<string>();
  const live = new Set<string>();
  const targets = new Map<Element, string>();
  const queue: Queued[] = [];

  const pump = () => {
    while (!disposed && inflight < MAX_IN_FLIGHT && queue.length > 0) {
      const next = queue.shift()!;
      inflight += 1;
      void (async () => {
        try {
          const result = await api().dbFileThumb(next.slug, next.relPath, FILE_THUMB_EDGE);
          if (disposed || !result.ok) return;
          const url = URL.createObjectURL(
            new Blob([result.value.bytes as BlobPart], { type: result.value.mime }),
          );
          live.add(url);
          onUrl(next.relPath, url);
        } catch {
          // A refused read, a missing file or bytes that will not decode leave
          // the cell as it was before this feature existed: the plain path.
        } finally {
          inflight -= 1;
          pump();
        }
      })();
    }
  };

  const enqueue = (relPath: string) => {
    if (disposed || started.has(relPath)) return;
    started.add(relPath);
    queue.push({ slug, relPath });
    pump();
  };

  const onIntersect: IntersectionObserverCallback = (entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      const relPath = targets.get(entry.target);
      targets.delete(entry.target);
      observer?.unobserve(entry.target);
      if (relPath) enqueue(relPath);
    }
  };

  const release = () => {
    observer?.disconnect();
    observer = null;
    targets.clear();
    queue.length = 0;
    started.clear();
    for (const url of live) URL.revokeObjectURL(url);
    live.clear();
  };

  return {
    observe(el, relPath) {
      if (disposed) return () => {};
      if (typeof IntersectionObserver === "undefined") {
        // No observer to ask (a plain DOM without one): read it rather than
        // leave the cell blank forever.
        enqueue(relPath);
        return () => {};
      }
      if (!observer) {
        /**
         * Rooted at the viewport, deliberately.
         *
         * `.data-studio__table-scroll` is the table's own box, but the sheet
         * gives it `overflow-x` only — vertically the rows are cut by the page's
         * scroller above it. An observer whose root is that box is clipped only
         * by the boxes *between* the cell and the root, so a box that never
         * clips vertically reports every one of 314 rows as visible and reads
         * the whole table. The document root clips against the viewport *and*
         * every scrolling ancestor, which is exactly "the rows the operator can
         * see", and stays correct if the table later grows its own scroller.
         */
        observer = new IntersectionObserver(onIntersect, { threshold: 0 });
      }
      targets.set(el, relPath);
      observer.observe(el);
      return () => {
        targets.delete(el);
        observer?.unobserve(el);
      };
    },
    setSlug(next) {
      if (next === slug) return;
      const first = slug === "";
      slug = next;
      // The first slug is not a change: the store starts empty.
      if (first) return;
      release();
      onReset();
    },
    activate() {
      disposed = false;
    },
    dispose() {
      disposed = true;
      release();
      onReset();
    },
  };
}

export function useDatabaseFileThumbs(slug: string): FileThumbs {
  const [urls, setUrls] = useState<Record<string, string>>({});
  const store = useRef<Store | null>(null);
  if (!store.current) {
    store.current = createStore(
      (relPath, url) =>
        setUrls((prev) => (prev[relPath] ? prev : { ...prev, [relPath]: url })),
      () => setUrls({}),
    );
  }
  const current = store.current;

  // A different database means different files; the paths carry their own slug,
  // so what was drawn for the last one is dead weight from here on.
  useEffect(() => {
    current.setSlug(slug);
  }, [current, slug]);

  // Mount once, release on unmount — and survive React's double-invoked effects,
  // which run the cleanup and then the body again on the same store.
  useEffect(() => {
    current.activate();
    return () => current.dispose();
  }, [current]);

  return {
    urlFor: (relPath: string) => urls[relPath],
    observe: current.observe,
  };
}
