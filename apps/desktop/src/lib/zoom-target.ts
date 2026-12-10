/**
 * Which surface a zoom gesture is aimed at.
 *
 * The window owns one chord family — `Ctrl` (or `Cmd`) with the mouse wheel, and
 * `Ctrl` `+` / `-` / `0` — and two surfaces to spend it on: the dock's reading
 * size and the page's. A second chord for the second surface would be a bug in
 * the reserved list, so the gesture is routed by where the operator is pointing,
 * the way every editor with two panes does it:
 *
 *  - the wheel goes wherever the pointer is, because the event carries its own
 *    target;
 *  - the keys are not pointed at anything, so they follow the surface the
 *    pointer last touched — and when the pointer has never been over the dock
 *    (a keyboard-only operator on a fresh window) they go to the page, which is
 *    the larger thing on screen and the one the ask was about.
 *
 * A window with no page pane at all — the dock's own full-screen mode, or a
 * harness that mounts the chat panel alone — has nothing else to zoom, so the
 * dock takes the keys. That is the behaviour those surfaces had before the page
 * became zoomable, and keeping it means the dock's zoom does not disappear
 * because a second target was added.
 */

/** The pane a gesture would resize. */
export type ZoomSurface = "chat" | "page";

const CHAT_PANEL = ".chat-panel";
const PAGE_PANE = ".shell__main";

/**
 * The element the pointer was last seen over.
 *
 * Module-level because it is one fact about one window, and both providers read
 * it: the dock's handler and the page's must agree on what the keys mean, and a
 * context would put one of them in the position of asking the other.
 */
let lastPointer: Element | null = null;

function remember(target: EventTarget | null): void {
  if (target instanceof Element) lastPointer = target;
}

let tracking = false;

/**
 * Watch where the pointer is, once per window.
 *
 * `pointerover` (not `pointermove`) is the event that fires when the pointer
 * crosses into a new element, which is exactly the fact the keys need; the wheel
 * is watched too because a wheel dispatched at a point — a rig, a trackpad
 * gesture that does not move the pointer — still says where the operator is
 * working. The listeners are never removed: they hold no reference to a
 * component, and the window outlives every mount of the providers.
 */
export function installZoomPointerTracking(): void {
  if (tracking || typeof window === "undefined") return;
  tracking = true;
  window.addEventListener("pointerover", (event) => remember(event.target), true);
  window.addEventListener("pointerdown", (event) => remember(event.target), true);
  window.addEventListener("wheel", (event) => remember(event.target), {
    capture: true,
    passive: true,
  });
}

/**
 * The surface a `Ctrl` chord belongs to: the dock when the pointer (or the
 * caret) is in it or there is no page at all, the page otherwise.
 */
export function zoomSurfaceFor(activeElement: Element | null): ZoomSurface {
  if (lastPointer?.closest(CHAT_PANEL)) return "chat";
  if (activeElement?.closest(CHAT_PANEL)) return "chat";
  if (typeof document !== "undefined" && !document.querySelector(PAGE_PANE)) {
    return "chat";
  }
  return "page";
}
