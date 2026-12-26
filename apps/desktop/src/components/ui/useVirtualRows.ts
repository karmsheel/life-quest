import { useCallback, useLayoutEffect, useMemo, useState } from "react";
import type { RefObject } from "react";

export type VirtualRowsOptions = {
  count: number;
  rowHeight: number;
  overscan?: number;
  /** At or below this count every row renders with no windowing. Default 80. */
  threshold?: number;
  containerRef: RefObject<HTMLElement | null>;
};

export type VirtualRowsResult = {
  virtualized: boolean;
  startIndex: number;
  /** Exclusive. */
  endIndex: number;
  topSpacerPx: number;
  bottomSpacerPx: number;
  scrollToIndex: (index: number) => void;
};

type Metrics = { top: number; viewport: number };

/** The element itself when it scrolls, else the nearest scrollable ancestor, else null. */
function scrollBoxOf(element: HTMLElement): HTMLElement | null {
  let node: HTMLElement | null = element;
  while (node) {
    const overflowY = getComputedStyle(node).overflowY;
    if (overflowY === "auto" || overflowY === "scroll" || overflowY === "overlay") return node;
    node = node.parentElement;
  }
  return null;
}

/** How far into the container the viewport has scrolled, and how tall the viewport is. */
function readMetrics(element: HTMLElement | null): Metrics {
  if (!element || !element.isConnected) return { top: 0, viewport: 0 };
  const box = scrollBoxOf(element);
  if (!box) {
    return {
      top: Math.max(0, -element.getBoundingClientRect().top),
      viewport: typeof window === "undefined" ? 0 : window.innerHeight,
    };
  }
  if (box === element) return { top: Math.max(0, box.scrollTop), viewport: box.clientHeight };
  const offset = box.getBoundingClientRect().top - element.getBoundingClientRect().top;
  return { top: Math.max(0, offset), viewport: box.clientHeight };
}

/**
 * Fixed-row-height windowing with no dependencies.
 *
 * Small lists, zero-height containers (headless render / first paint), and lists whose
 * window already covers every row all fall back to rendering every row unchanged.
 */
export function useVirtualRows({
  count,
  rowHeight,
  overscan = 10,
  threshold = 80,
  containerRef,
}: VirtualRowsOptions): VirtualRowsResult {
  const [metrics, setMetrics] = useState<Metrics>({ top: 0, viewport: 0 });

  useLayoutEffect(() => {
    const element = containerRef.current;
    const measure = () => {
      const next = readMetrics(element);
      setMetrics((prev) =>
        prev.top === next.top && prev.viewport === next.viewport ? prev : next,
      );
    };
    measure();
    if (!element) return;
    const box = scrollBoxOf(element);
    window.addEventListener("resize", measure, { passive: true });
    if (box) box.addEventListener("scroll", measure, { passive: true });
    else window.addEventListener("scroll", measure, { passive: true });
    const observer =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(box ?? element);
    return () => {
      window.removeEventListener("resize", measure);
      if (box) box.removeEventListener("scroll", measure);
      else window.removeEventListener("scroll", measure);
      observer?.disconnect();
    };
  }, [containerRef, count, rowHeight, overscan, threshold]);

  const scrollToIndex = useCallback(
    (index: number) => {
      const element = containerRef.current;
      if (!element) return;
      const clamped = Math.max(0, Math.min(index, Math.max(0, count - 1)));
      const box = scrollBoxOf(element);
      if (!box) {
        const top = element.getBoundingClientRect().top + window.scrollY;
        window.scrollTo({
          top: Math.max(0, top + clamped * rowHeight - window.innerHeight / 3),
        });
        setMetrics(readMetrics(element));
        return;
      }
      const offset =
        box === element
          ? 0
          : element.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop;
      const center = Math.max(0, (box.clientHeight - rowHeight) / 2);
      box.scrollTop = Math.max(0, offset + clamped * rowHeight - center);
      setMetrics(readMetrics(element));
    },
    [containerRef, count, rowHeight],
  );

  return useMemo<VirtualRowsResult>(() => {
    const all: VirtualRowsResult = {
      virtualized: false,
      startIndex: 0,
      endIndex: count,
      topSpacerPx: 0,
      bottomSpacerPx: 0,
      scrollToIndex,
    };
    if (count <= threshold || rowHeight <= 0 || metrics.viewport <= 0) return all;
    const first = Math.floor(metrics.top / rowHeight);
    const visibleEnd = Math.ceil((metrics.top + metrics.viewport) / rowHeight);
    const startIndex = Math.max(0, Math.min(count, first - overscan));
    const endIndex = Math.max(startIndex, Math.min(count, visibleEnd + overscan));
    if (endIndex - startIndex >= count) return all;
    return {
      virtualized: true,
      startIndex,
      endIndex,
      topSpacerPx: startIndex * rowHeight,
      bottomSpacerPx: Math.max(0, (count - endIndex) * rowHeight),
      scrollToIndex,
    };
  }, [count, rowHeight, overscan, threshold, metrics, scrollToIndex]);
}
