import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import {
  domainLens,
  overviewLens,
  unlockedAreas,
} from "@lifequest/vault-core/pure";
import { useOptionalTheme } from "@/components/theme/ThemeProvider";
import {
  DEFAULT_DOMAIN_PICKER,
  resolveDomainPicker,
  type DomainPickerRecipe,
} from "@/lib/themes/theme-file";
import { useVault } from "@/state/VaultProvider";
import { useDomainLens } from "./useActiveDomain";

const OVERVIEW_KEY = "__overview__";

/** The union lens, as the bar writes it. The stored area name stays "Life". */
const OVERVIEW_LABEL = "LIFE";

/**
 * The classes the older variant rules still key on, so a theme that only set
 * `variant` keeps its picture: pill chips, icon letters, and the stacked
 * column. Segment (the life-mark default) adds none, which is what segmented
 * always did.
 */
function switcherClass(recipe: DomainPickerRecipe): string {
  const legacy = [
    recipe.chips === "pill" ? "domain-switcher--pill" : "",
    recipe.labels === "initials" ? "domain-switcher--icons" : "",
    recipe.arrangement === "stack" ? "domain-switcher--list" : "",
  ].filter(Boolean);
  return ["domain-switcher", ...legacy].join(" ");
}

/**
 * The window's area lens.
 *
 * One life is the product's first surface, so the strip says "LIFE" and offers
 * nothing to switch until a second area is unlocked. With two or more unlocked
 * areas the same band becomes the control the worn recipe names. Life mark,
 * the default, is a round LIFE button in the centre and the areas on either
 * side. Named strip leads with LIFE. Initials keeps the circle and spends the
 * width on letters. Stack is a column, LIFE first. Locked and archived areas
 * are never chips. The stylesheet owns the pixels; this component only sets
 * the recipe's data attributes.
 */
export function DomainSwitcher() {
  const { snapshot, setLens, booting } = useVault();
  const lens = useDomainLens();
  const choice = useOptionalTheme()?.chrome.domainPicker ?? DEFAULT_DOMAIN_PICKER;
  const recipe = resolveDomainPicker(choice);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});

  const areas = useMemo(() => {
    if (!snapshot) return [];
    return unlockedAreas(snapshot.domains);
  }, [snapshot]);

  const centred = recipe.arrangement === "centre";
  const { leading, trailing } = useMemo(() => {
    if (!centred) return { leading: [], trailing: areas };
    const mid = Math.ceil(areas.length / 2);
    return { leading: areas.slice(0, mid), trailing: areas.slice(mid) };
  }, [areas, centred]);

  // Arrow keys follow the eye. Centre is left side, LIFE, right side. Leading
  // and stack put LIFE first, then the areas in their usual order.
  const order: Array<string | null> = useMemo(
    () =>
      centred
        ? [...leading.map((d) => d.slug), null, ...trailing.map((d) => d.slug)]
        : [null, ...areas.map((d) => d.slug)],
    [areas, centred, leading, trailing],
  );

  const leadingRef = useRef<HTMLDivElement>(null);
  const trailingRef = useRef<HTMLDivElement>(null);
  const switcherRef = useRef<HTMLDivElement>(null);

  // Both sides take the wider group's width, so LIFE stays on the bar's centre
  // line when one side has more chips or longer names than the other. The
  // measurement is taken from the words, not from the laid-out boxes: a side
  // that has already been squeezed must still report its full width, or the
  // first paint's ellipsis would be written back as the control's width and the
  // names would never recover when the strip had room for them. The titlebar
  // lens then sizes the whole control against the room the strip actually has
  // (the rail and the trailing cluster keep their floors), so a normal window
  // shows every name and only a genuinely narrow one ellipsizes.
  useLayoutEffect(() => {
    const switcherEl = switcherRef.current;
    const tabsEl = switcherEl?.querySelector<HTMLElement>(
      ".domain-switcher__tabs",
    );
    if (!centred) {
      if (tabsEl) tabsEl.style.width = "";
      return;
    }
    const leadingEl = leadingRef.current;
    const trailingEl = trailingRef.current;
    if (!leadingEl || !trailingEl || !switcherEl) return;

    /** One option's width with its label at its natural length. */
    const naturalOptionWidth = (el: HTMLElement) => {
      const style = getComputedStyle(el);
      const chrome =
        (Number.parseFloat(style.paddingLeft) || 0) +
        (Number.parseFloat(style.paddingRight) || 0) +
        (Number.parseFloat(style.borderLeftWidth) || 0) +
        (Number.parseFloat(style.borderRightWidth) || 0);
      const label = el.querySelector<HTMLElement>(
        ".domain-switcher__name, .domain-switcher__initial",
      );
      // `scrollWidth` is the unclipped text: it still reports the full word
      // while the span is ellipsized.
      const text = label ? label.scrollWidth : 0;
      return Math.max(el.getBoundingClientRect().width, text + chrome);
    };

    /** One side's width at its widest, labels and hairline gaps included. */
    const naturalWidth = (el: HTMLElement) => {
      const children = Array.from(el.children) as HTMLElement[];
      if (children.length === 0) return 0;
      const gap = Number.parseFloat(getComputedStyle(el).columnGap || "0") || 0;
      let width = 0;
      for (let i = 0; i < children.length; i += 1) {
        width += naturalOptionWidth(children[i]);
        if (i > 0) width += gap;
      }
      return width;
    };

    /**
     * How wide the control may grow inside the strip before it starts taking
     * room from the rail or the trailing cluster. Only the titlebar lens asks:
     * every other placement owns a fixed width and lets the flex row shrink.
     *
     * The strip is five tracks (rail · gap · lens · gap · cluster), and the two
     * gaps are equal shares of what is left. The widest the lens may become is
     * therefore the whole room between its two neighbours — not the symmetric
     * `window - 2 × the wider neighbour` the old three-track strip implied.
     * Reading the two occupied widths separately is what lets the gaps stay
     * equal when the rail is wide and the controls are narrow.
     */
    const availableWidth = () => {
      const lens = switcherEl.closest<HTMLElement>(".window-titlebar__lens");
      const bar = lens?.parentElement;
      if (!lens || !bar || bar.clientWidth <= 0) return Number.POSITIVE_INFINITY;
      const barStyle = getComputedStyle(bar);
      const barWidth =
        bar.clientWidth -
        (Number.parseFloat(barStyle.paddingLeft) || 0) -
        (Number.parseFloat(barStyle.paddingRight) || 0);
      const place = bar.getAttribute("data-nav-place");
      const trailing = bar.querySelector<HTMLElement>(
        ".window-titlebar__trailing",
      );
      const trailingWidth = trailing?.getBoundingClientRect().width ?? 0;
      // The rail reaches over the strip only when it is docked on the leading
      // edge. Floating, it rides below the strip; on the trailing edge it stops
      // at the strip's bottom, so neither reserves a leading track.
      const railWidth =
        place === "floating" || place === "right"
          ? 0
          : (document
              .querySelector<HTMLElement>(".nav-rail")
              ?.getBoundingClientRect().width ?? 0);
      // A theme can move the wing switcher into the strip's leading corner as a
      // fixed overlay; the leading floor must clear it even though it is not in
      // the grid. It only narrows the control's allowance — the grid already
      // reserves the rail's own width.
      const wing = bar.querySelector<HTMLElement>(
        ".chrome-bar--titlebar-left",
      );
      const wingFloor = wing ? wing.getBoundingClientRect().right + 8 : 0;
      const leading = Math.max(railWidth, wingFloor);
      const lensStyle = getComputedStyle(lens);
      const margins =
        (Number.parseFloat(lensStyle.marginLeft) || 0) +
        (Number.parseFloat(lensStyle.marginRight) || 0);
      const lensPadding =
        (Number.parseFloat(lensStyle.paddingLeft) || 0) +
        (Number.parseFloat(lensStyle.paddingRight) || 0);
      const declaredMax = Number.parseFloat(lensStyle.maxWidth);
      let available =
        barWidth - leading - trailingWidth - margins - lensPadding;
      if (Number.isFinite(declaredMax)) {
        available = Math.min(available, declaredMax - lensPadding);
      }
      return Math.max(0, available);
    };

    let frame = 0;
    const apply = () => {
      const sideWidth = Math.ceil(
        Math.max(naturalWidth(leadingEl), naturalWidth(trailingEl)),
      );
      if (sideWidth <= 0) return;
      const basis = `${sideWidth}px`;
      for (const el of [leadingEl, trailingEl]) {
        // Grow is unnecessary — the control is as wide as its content — and the
        // titlebar's own width below is what makes the row shrink only when the
        // window really cannot hold the names.
        if (el.style.flexBasis !== basis) el.style.flexBasis = basis;
        el.style.flexGrow = "0";
        el.style.flexShrink = "1";
      }

      const tabs = switcherEl.querySelector<HTMLElement>(
        ".domain-switcher__tabs",
      );
      if (!tabs) return;
      const tabsStyle = getComputedStyle(tabs);
      const tabsPadding =
        (Number.parseFloat(tabsStyle.paddingLeft) || 0) +
        (Number.parseFloat(tabsStyle.paddingRight) || 0);
      const gap = Number.parseFloat(tabsStyle.columnGap || "0") || 0;
      const overview = refs.current[OVERVIEW_KEY];
      const overviewWidth = overview?.getBoundingClientRect().width ?? 0;
      const needed = Math.ceil(
        2 * sideWidth + overviewWidth + 2 * gap + tabsPadding,
      );
      const max = availableWidth();
      if (Number.isFinite(max)) {
        tabs.style.width = `${Math.max(0, Math.min(needed, Math.floor(max)))}px`;
      } else {
        tabs.style.width = "";
      }
    };

    apply();
    if (typeof ResizeObserver !== "function") return;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(apply);
    });
    for (const child of [...leadingEl.children, ...trailingEl.children]) {
      observer.observe(child);
    }
    // The strip's room changes with the window and with the rail's width; the
    // trailing cluster can also come and go with the dock.
    const lens = switcherEl.closest<HTMLElement>(".window-titlebar__lens");
    const bar = lens?.parentElement;
    if (bar) observer.observe(bar);
    const trailing = bar?.querySelector<HTMLElement>(".window-titlebar__trailing");
    if (trailing) observer.observe(trailing);
    const rail = document.querySelector<HTMLElement>(".nav-rail");
    if (rail) observer.observe(rail);
    window.addEventListener("resize", apply);
    const fonts = document.fonts?.ready;
    if (fonts) void fonts.then(apply);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("resize", apply);
      if (tabsEl) tabsEl.style.width = "";
    };
  }, [centred, leading, trailing, recipe.chips, recipe.labels, recipe.mark]);

  async function onChange(nextSlug: string | null) {
    if (pending) return;
    if (nextSlug === null) {
      if (lens.kind === "overview") return;
    } else if (lens.kind === "domain" && lens.slug === nextSlug) {
      return;
    }
    setPending(true);
    setError(null);
    try {
      const result = await setLens(
        nextSlug ? domainLens(nextSlug) : overviewLens(),
      );
      if (!result.ok) {
        setError(result.error);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to switch area");
    } finally {
      setPending(false);
    }
  }

  function optionKey(slug: string | null): string {
    return slug ?? OVERVIEW_KEY;
  }

  function move(fromSlug: string | null, key: "ArrowLeft" | "ArrowRight") {
    const index = order.findIndex((s) => s === fromSlug);
    if (index < 0 || order.length === 0) return;
    const next =
      key === "ArrowRight"
        ? order[(index + 1) % order.length]
        : order[(index - 1 + order.length) % order.length];
    void onChange(next);
    refs.current[optionKey(next)]?.focus();
  }

  function onKeyDown(
    slug: string | null,
    event: KeyboardEvent<HTMLButtonElement>,
  ) {
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      move(slug, event.key);
    }
  }

  // Fewer than two unlocked areas: one surface, so the band is a quiet label
  // rather than a control. It keeps the tab's height and centres the word, so
  // the strip reads the same before and after the switcher appears.
  if (booting && !snapshot) {
    return (
      <div className="domain-switcher domain-switcher--quiet" aria-busy="true">
        <span className="domain-switcher__life">{OVERVIEW_LABEL}</span>
      </div>
    );
  }

  if (areas.length < 2) {
    return (
      <div className="domain-switcher domain-switcher--quiet">
        <span className="domain-switcher__life">{OVERVIEW_LABEL}</span>
      </div>
    );
  }

  const overviewSelected = lens.kind === "overview";
  const initial = (name: string) => name.trim().charAt(0).toUpperCase();

  function renderArea(d: (typeof areas)[number]) {
    const selected = lens.kind === "domain" && lens.slug === d.slug;
    return (
      <button
        key={d.slug}
        type="button"
        role="radio"
        aria-checked={selected}
        tabIndex={selected ? 0 : -1}
        aria-disabled={pending || undefined}
        className={`ui-segmented__option${selected ? " is-active" : ""}`}
        ref={(el) => {
          refs.current[d.slug] = el;
        }}
        onClick={() => void onChange(d.slug)}
        onKeyDown={(event) => onKeyDown(d.slug, event)}
      >
        {recipe.labels === "initials" ? (
          <span className="domain-switcher__initial" aria-hidden="true">
            {initial(d.meta.name)}
          </span>
        ) : (
          <span className="domain-switcher__name">{d.meta.name}</span>
        )}
      </button>
    );
  }

  const overviewButton = (
    <button
      type="button"
      role="radio"
      aria-checked={overviewSelected}
      tabIndex={overviewSelected ? 0 : -1}
      aria-disabled={pending || undefined}
      className={`ui-segmented__option domain-switcher__overview${overviewSelected ? " is-active" : ""}`}
      ref={(el) => {
        refs.current[OVERVIEW_KEY] = el;
      }}
      onClick={() => void onChange(null)}
      onKeyDown={(event) => onKeyDown(null, event)}
    >
      <span className="domain-switcher__name">{OVERVIEW_LABEL}</span>
    </button>
  );

  return (
    <div
      ref={switcherRef}
      className={switcherClass(recipe)}
      data-mode={choice.mode}
      data-arrangement={recipe.arrangement}
      data-mark={recipe.mark}
      data-labels={recipe.labels}
      data-chips={recipe.chips}
    >
      <div
        className="ui-segmented domain-switcher__tabs"
        role="radiogroup"
        aria-label="Area lens"
      >
        {centred ? (
          <>
            <div
              className="domain-switcher__side domain-switcher__side--leading"
              ref={leadingRef}
            >
              {leading.map((d) => renderArea(d))}
            </div>
            {overviewButton}
            <div
              className="domain-switcher__side domain-switcher__side--trailing"
              ref={trailingRef}
            >
              {trailing.map((d) => renderArea(d))}
            </div>
          </>
        ) : (
          <>
            {overviewButton}
            {areas.map((d) => renderArea(d))}
          </>
        )}
      </div>
      {error ? (
        <span className="domain-switcher__error" role="alert">
          {error}
        </span>
      ) : null}
    </div>
  );
}
