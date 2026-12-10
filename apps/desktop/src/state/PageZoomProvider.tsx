/**
 * The page's zoom, held for the window.
 *
 * One provider above the shell publishes the size every page is drawn at, and
 * owns the gestures that change it — the same chord family the dock's reading
 * size answers to, routed by pointer (`lib/zoom-target.ts`). The picker in the
 * window strip edits the same value through this provider, so a notch pressed
 * there and a notch taken with `Ctrl` and the wheel are one setting, not two.
 *
 * The value reaches the sheet as one CSS custom property, `--page-zoom`, written
 * by `AppShell` on the wrapper inside the scroll container. It is a property
 * rather than an inline `zoom` on that element for two reasons: the wrapper's
 * rule reads it (so the stylesheet, not the component, decides what a zoom
 * means), and a rig can read the number off the DOM and compare it with the box
 * it produced.
 *
 * The keys are the page's only while the page owns the chord:
 * `zoomSurfaceFor` hands them to the dock when the pointer or the caret is over
 * it, and the dock's own provider handles them there (see
 * `ChatDisplayProvider`). Both listeners sit on the window in the capture phase
 * so a sheet that swallows Escape cannot also swallow a zoom, and the wheel's is
 * non-passive because it calls `preventDefault`.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  DEFAULT_PAGE_ZOOM,
  PAGE_ZOOM_MAX,
  PAGE_ZOOM_MIN,
  PAGE_ZOOM_STEP,
  clampPageZoom,
  readPageZoom,
  writePageZoom,
} from "@/lib/page-zoom";
import { installZoomPointerTracking, zoomSurfaceFor } from "@/lib/zoom-target";

type PageZoomContextValue = {
  /** The sheet's size in percent of its base. */
  zoom: number;
  /** Set the size directly; out-of-range values are clamped and stepped. */
  setZoom: (zoom: number) => void;
  /** Step the size one notch up (`1`) or down (`-1`). */
  stepZoom: (direction: 1 | -1) => void;
  /** Back to the shipped 100%. */
  reset: () => void;
  canZoomIn: boolean;
  canZoomOut: boolean;
};

const PageZoomContext = createContext<PageZoomContextValue | null>(null);

export function PageZoomProvider({ children }: { children: ReactNode }) {
  const [zoom, setZoomState] = useState<number>(() => readPageZoom());

  // Every change lands in the window's storage, so a reload wears the size the
  // operator picked.
  useEffect(() => {
    writePageZoom(zoom);
  }, [zoom]);

  const setZoom = useCallback((next: number) => {
    setZoomState(clampPageZoom(next));
  }, []);

  const stepZoom = useCallback((direction: 1 | -1) => {
    setZoomState((current) => clampPageZoom(current + direction * PAGE_ZOOM_STEP));
  }, []);

  const reset = useCallback(() => setZoomState(DEFAULT_PAGE_ZOOM), []);

  useEffect(() => {
    installZoomPointerTracking();

    function onKeyDown(event: KeyboardEvent) {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      // The dock's provider owns the chord while the operator is working in the
      // dock; the two listeners are exclusive by this one predicate.
      if (zoomSurfaceFor(document.activeElement) !== "page") return;
      const key = event.key;
      if (key === "+" || key === "=") {
        event.preventDefault();
        stepZoom(1);
        return;
      }
      if (key === "-" || key === "_") {
        event.preventDefault();
        stepZoom(-1);
        return;
      }
      if (key === "0") {
        event.preventDefault();
        reset();
      }
    }

    function onWheel(event: WheelEvent) {
      if (!(event.ctrlKey || event.metaKey)) return;
      const target = event.target;
      if (!(target instanceof Element)) return;
      // The dock is a pane of its own with a size of its own: a wheel over it is
      // its zoom, not the page's.
      if (target.closest(".chat-panel")) return;
      // Only the sheet. The rail and the strip are chrome, and a page zoom that
      // answered a wheel over them would be a window zoom by another name.
      if (!target.closest(".shell__main")) return;
      if (event.deltaY === 0) return;
      event.preventDefault();
      stepZoom(event.deltaY < 0 ? 1 : -1);
    }

    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("wheel", onWheel);
    };
  }, [reset, stepZoom]);

  const value = useMemo<PageZoomContextValue>(
    () => ({
      zoom,
      setZoom,
      stepZoom,
      reset,
      canZoomIn: zoom < PAGE_ZOOM_MAX,
      canZoomOut: zoom > PAGE_ZOOM_MIN,
    }),
    [reset, setZoom, stepZoom, zoom],
  );

  return (
    <PageZoomContext.Provider value={value}>
      {children}
    </PageZoomContext.Provider>
  );
}

/** The page's zoom. A surface that renders a control must sit inside the provider. */
export function usePageZoom(): PageZoomContextValue {
  const context = useContext(PageZoomContext);
  if (!context) {
    throw new Error("usePageZoom must be used inside PageZoomProvider");
  }
  return context;
}

/**
 * The page's zoom when there is a provider, and `null` when there is not.
 *
 * Rigs mount the real shell, the real window strip and the real picker without
 * the app's provider stack; those pages get the shipped 100% and an inert
 * stepper, and the app itself always mounts the provider in `App.tsx`, so the
 * fallback cannot mask a missing one in production. The alternative — adding the
 * provider to every harness — would make each of them carry a setting none of
 * them asserts.
 */
export function useOptionalPageZoom(): PageZoomContextValue | null {
  return useContext(PageZoomContext);
}
