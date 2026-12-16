/**
 * The page's own zoom: how large the sheet's content is drawn.
 *
 * The dock's reading size answers "the agent's prose is too small"; this is the
 * same question asked of the page — a dashboard read on a laptop at arm's
 * length, a table on a monitor across the desk. It is deliberately a second
 * setting rather than one window zoom: the dock already has a size of its own,
 * and a window factor would compound with it, so the two would stop being
 * independent (see `ChatDisplayProvider`).
 *
 * The value is the CSS `zoom` the sheet's content wrapper wears, in percent.
 * The range stops at 150 where the dock's text stops at 200: prose reflows at
 * any size, a board does not — a two-column lane at 200% is one column and a
 * different page.
 *
 * Like the dock's reading pair it belongs to the window, not the vault: a small
 * laptop and a large monitor want different sizes, and the same vault should not
 * have to be told twice.
 */

/** The shallowest and deepest the page is drawn, in percent. */
export const PAGE_ZOOM_MIN = 80;
export const PAGE_ZOOM_MAX = 150;

/** One notch of the wheel or of the picker's stepper. */
export const PAGE_ZOOM_STEP = 10;

/** The size the sheet ships at. */
export const DEFAULT_PAGE_ZOOM = 100;

/** The one key this window's page size lives under. */
export const PAGE_ZOOM_STORAGE_KEY = "lifequest-page-zoom";

/** A zoom the sheet can draw, whatever was stored or asked for. */
export function clampPageZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return DEFAULT_PAGE_ZOOM;
  const stepped = Math.round(zoom / PAGE_ZOOM_STEP) * PAGE_ZOOM_STEP;
  return Math.min(PAGE_ZOOM_MAX, Math.max(PAGE_ZOOM_MIN, stepped));
}

/** The window's page size, or the shipped one when nothing usable is stored. */
export function readPageZoom(): number {
  if (typeof window === "undefined") return DEFAULT_PAGE_ZOOM;
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(PAGE_ZOOM_STORAGE_KEY);
  } catch {
    return DEFAULT_PAGE_ZOOM;
  }
  if (!raw) return DEFAULT_PAGE_ZOOM;
  try {
    const parsed = JSON.parse(raw) as unknown;
    return typeof parsed === "number"
      ? clampPageZoom(parsed)
      : DEFAULT_PAGE_ZOOM;
  } catch {
    return DEFAULT_PAGE_ZOOM;
  }
}

/** Persist the size. A storage failure is reported, never swallowed. */
export function writePageZoom(zoom: number): boolean {
  if (typeof window === "undefined") return false;
  try {
    window.localStorage.setItem(PAGE_ZOOM_STORAGE_KEY, JSON.stringify(zoom));
    return true;
  } catch {
    return false;
  }
}

/**
 * The effective CSS `zoom` factor active on `el` (1 when unzoomed).
 *
 * `.shell__page` wears `zoom: var(--page-zoom, 1)`. Under CSS `zoom`,
 * `getBoundingClientRect()` and pointer `clientX`/`clientY` are in viewport
 * (zoomed) pixels, while `getComputedStyle()` lengths, `rem`, and inline
 * `style` values (`minHeight`, `width`, `transform`) are in unzoomed CSS
 * pixels. Divide viewport-space measurements by `effectiveZoom(el)` before
 * mixing them with CSS-space arithmetic or writing them back to `style`.
 */
export function effectiveZoom(el: Element | null): number {
  if (!el || typeof window === "undefined") return 1;
  const native = (el as Element & { currentCSSZoom?: number }).currentCSSZoom;
  if (typeof native === "number" && Number.isFinite(native) && native > 0) {
    return native;
  }
  const raw = Number.parseFloat(
    window.getComputedStyle(el).getPropertyValue("--page-zoom"),
  );
  return Number.isFinite(raw) && raw > 0 ? raw : 1;
}
