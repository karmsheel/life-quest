import { useLayoutEffect, type RefObject } from "react";

/**
 * Hang a mini sidebar off the rail.
 *
 * A page's secondary column is not a column inside the sheet: it stands against
 * the nav rail as a second, thinner sidebar, and the sheet starts after it. The
 * rail facts that placement needs — where the sheet's content box starts, where
 * the wing switcher's top is, where the divider above the Log sits — are not
 * expressible in CSS from inside the page, so they are measured once per layout
 * and written to the root as `--shelf-left`, `--shelf-top` and `--shelf-height`.
 * The page's stylesheet then places its column with those three numbers, and a
 * folded rail, a resized window or a growing chats list re-measures.
 *
 * `ready` is whatever the page waits on before it renders its root (usually the
 * vault snapshot): the effect re-runs when it changes, because the root does
 * not exist until it does.
 */
export function useShelfGeometry(
  rootRef: RefObject<HTMLElement | null>,
  ready: unknown,
) {
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    let frame = 0;
    let tries = 0;
    let resizeObserver: ResizeObserver | null = null;
    let mutationObserver: MutationObserver | null = null;

    // The rail's chrome resolves after the first commit (the wing switcher and
    // the foot's dividers arrive with it), so the first read can find nothing.
    // Retry on frames until both landmarks exist, then watch the rail for later
    // changes (a fold, a chat list, a footer edit).
    const apply = (): boolean => {
      const content = root.closest(".shell__content");
      const wings = document.querySelector(".nav-rail__wings");
      const dividers = document.querySelectorAll(
        ".nav-rail__section--bottom .nav-rail__divider",
      );
      const last = dividers[dividers.length - 1];
      if (!content || !wings || !last) return false;
      const contentBox = content.getBoundingClientRect();
      const wingBox = wings.getBoundingClientRect();
      const dividerBox = last.getBoundingClientRect();
      root.style.setProperty("--shelf-left", `${Math.round(contentBox.left)}px`);
      root.style.setProperty("--shelf-top", `${Math.round(wingBox.top)}px`);
      root.style.setProperty(
        "--shelf-height",
        `${Math.round(dividerBox.top - wingBox.top)}px`,
      );
      return true;
    };
    const ensure = () => {
      if (apply() || tries++ > 120) return;
      frame = requestAnimationFrame(ensure);
    };
    ensure();

    const relayout = () => {
      void apply();
    };
    window.addEventListener("resize", relayout);
    const rail = document.querySelector(".nav-rail");
    if (rail) {
      resizeObserver = new ResizeObserver(relayout);
      resizeObserver.observe(rail);
      mutationObserver = new MutationObserver(relayout);
      mutationObserver.observe(rail, { childList: true, subtree: true });
    }
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", relayout);
      resizeObserver?.disconnect();
      mutationObserver?.disconnect();
    };
  }, [ready, rootRef]);
}
