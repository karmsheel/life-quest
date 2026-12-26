import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { Check, ChevronDown } from "lucide-react";
import {
  domainLens,
  overviewLens,
  unlockedAreas,
} from "@lifequest/vault-core/pure";
import { useOptionalTheme } from "@/components/theme/ThemeProvider";
import {
  DEFAULT_DOMAIN_PICKER,
  resolveAreaIconId,
  resolveDomainPicker,
  type DomainPickerRecipe,
} from "@/lib/themes/theme-file";
import { useVault } from "@/state/VaultProvider";
import { AREA_ICON_COMPONENTS, areaDotColor } from "./area-icons";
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
    recipe.labels === "icons" ? "domain-switcher--glyphs" : "",
    recipe.arrangement === "stack" ? "domain-switcher--list" : "",
    recipe.arrangement === "dropdown" ? "domain-switcher--dropdown" : "",
  ].filter(Boolean);
  return ["domain-switcher", ...legacy].join(" ");
}

/**
 * The window's area lens.
 *
 * One life is the product's first surface, so the strip says "LIFE" and offers
 * nothing to switch until a second area is unlocked. With two or more unlocked
 * areas the control wears the chosen mode:
 *
 *  - life-mark   round LIFE button centred, area names on either side
 *  - named-strip LIFE leads one horizontal row of chips, no circle
 *  - initials    centred LIFE circle, each area as its initial letter
 *  - icons       compact icons for LIFE and each area (customizable)
 *  - stack       vertical stack anchored at the bottom-left of the page
 *  - dropdown    single rectangular picker at the top-left of the title bar
 *
 * `showDots` adds a colored dot in front of each area across every mode.
 */
export function DomainSwitcher() {
  const { snapshot, setLens, booting } = useVault();
  const lens = useDomainLens();
  const choice = useOptionalTheme()?.chrome.domainPicker ?? DEFAULT_DOMAIN_PICKER;
  const recipe = resolveDomainPicker(choice);
  const showDots = Boolean(choice.showDots);
  const areaIcons = choice.areaIcons;
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const dropdownId = useId();
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuItemRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const areas = useMemo(() => {
    if (!snapshot) return [];
    return unlockedAreas(snapshot.domains);
  }, [snapshot]);

  const isDropdown = recipe.arrangement === "dropdown";
  const centred = recipe.arrangement === "centre";
  const { leading, trailing } = useMemo(() => {
    if (!centred) return { leading: [], trailing: areas };
    const mid = Math.ceil(areas.length / 2);
    return { leading: areas.slice(0, mid), trailing: areas.slice(mid) };
  }, [areas, centred]);

  // Arrow keys follow the eye. Centre is left side, LIFE, right side. Leading,
  // icons, stack, and dropdown put LIFE first, then the areas in sort order.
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

  // Close dropdown when switching away from dropdown mode or clicking outside.
  useEffect(() => {
    if (!isDropdown && dropdownOpen) {
      setDropdownOpen(false);
    }
  }, [isDropdown, dropdownOpen]);

  useEffect(() => {
    if (!dropdownOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target && switcherRef.current?.contains(target)) return;
      setDropdownOpen(false);
    };
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        setDropdownOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [dropdownOpen]);

  // Both sides take the wider group's width, so LIFE stays on the bar's centre
  // line when one side has more chips or longer names than the other.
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

    /** One option's width with its label (and optional colored dot) at natural length. */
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
      const dot = el.querySelector<HTMLElement>(".domain-switcher__dot");
      const gap = dot
        ? Number.parseFloat(style.columnGap || style.gap || "0") || 0
        : 0;
      const dotW = dot ? dot.getBoundingClientRect().width + gap : 0;
      // `scrollWidth` is the unclipped text: it still reports the full word
      // while the span is ellipsized.
      const text = label ? label.scrollWidth : 0;
      return Math.max(el.getBoundingClientRect().width, text + dotW + chrome);
    };

    /** One side's width at its widest, labels and hairline gaps included. */
    const naturalWidth = (el: HTMLElement) => {
      const children = Array.from(el.children) as HTMLElement[];
      if (children.length === 0) return 0;
      const gap = Number.parseFloat(getComputedStyle(el).columnGap || "0") || 0;
      let width = 0;
      for (let i = 0; i < children.length; i += 1) {
        width += naturalOptionWidth(children[i]!);
        if (i > 0) width += gap;
      }
      return width;
    };

    const availableWidth = () => {
      const lensEl = switcherEl.closest<HTMLElement>(".window-titlebar__lens");
      const bar = lensEl?.parentElement;
      if (!lensEl || !bar || bar.clientWidth <= 0)
        return Number.POSITIVE_INFINITY;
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
      const railWidth =
        place === "floating" || place === "right"
          ? 0
          : (document
              .querySelector<HTMLElement>(".nav-rail")
              ?.getBoundingClientRect().width ?? 0);
      const wing = bar.querySelector<HTMLElement>(
        ".chrome-bar--titlebar-left",
      );
      const wingFloor = wing ? wing.getBoundingClientRect().right + 8 : 0;
      const leading = Math.max(railWidth, wingFloor);
      const lensStyle = getComputedStyle(lensEl);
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
    const lensEl = switcherEl.closest<HTMLElement>(".window-titlebar__lens");
    const bar = lensEl?.parentElement;
    if (bar) observer.observe(bar);
    const trailing = bar?.querySelector<HTMLElement>(
      ".window-titlebar__trailing",
    );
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
  }, [
    centred,
    leading,
    trailing,
    recipe.chips,
    recipe.labels,
    recipe.mark,
    showDots,
  ]);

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

  function move(fromSlug: string | null, delta: -1 | 1) {
    const index = order.findIndex((s) => s === fromSlug);
    if (index < 0 || order.length === 0) return;
    const next = order[(index + delta + order.length) % order.length] ?? null;
    void onChange(next);
    refs.current[optionKey(next)]?.focus();
  }

  function onKeyDown(
    slug: string | null,
    event: KeyboardEvent<HTMLButtonElement>,
  ) {
    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      event.preventDefault();
      move(slug, 1);
    } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      event.preventDefault();
      move(slug, -1);
    }
  }

  // Fewer than two unlocked areas: one surface, so the band is a quiet label
  // rather than a control.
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
  const activeArea =
    lens.kind === "domain"
      ? (areas.find((d) => d.slug === lens.slug) ?? null)
      : null;

  if (isDropdown) {
    const activeLabel = activeArea ? activeArea.meta.name : OVERVIEW_LABEL;
    const activeSlug = activeArea ? activeArea.slug : null;
    const dropdownItems: Array<{
      slug: string | null;
      label: string;
      dotColor: string | null;
    }> = [
      { slug: null, label: OVERVIEW_LABEL, dotColor: null },
      ...areas.map((d) => ({
        slug: d.slug,
        label: d.meta.name,
        dotColor: areaDotColor(d),
      })),
    ];

    const openAndFocus = (index?: number) => {
      setDropdownOpen(true);
      const targetIndex =
        index ??
        Math.max(
          0,
          dropdownItems.findIndex((item) => item.slug === activeSlug),
        );
      requestAnimationFrame(() => {
        menuItemRefs.current[targetIndex]?.focus();
      });
    };

    const onTriggerKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        openAndFocus();
      }
    };

    const onItemKeyDown = (
      index: number,
      event: KeyboardEvent<HTMLButtonElement>,
    ) => {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        menuItemRefs.current[(index + 1) % dropdownItems.length]?.focus();
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        menuItemRefs.current[
          (index - 1 + dropdownItems.length) % dropdownItems.length
        ]?.focus();
      } else if (event.key === "Home") {
        event.preventDefault();
        menuItemRefs.current[0]?.focus();
      } else if (event.key === "End") {
        event.preventDefault();
        menuItemRefs.current[dropdownItems.length - 1]?.focus();
      }
    };

    const pickItem = (slug: string | null) => {
      setDropdownOpen(false);
      void onChange(slug);
      triggerRef.current?.focus();
    };

    return (
      <div
        ref={switcherRef}
        className={switcherClass(recipe)}
        data-mode={choice.mode}
        data-arrangement={recipe.arrangement}
        data-mark={recipe.mark}
        data-labels={recipe.labels}
        data-chips={recipe.chips}
        data-dots={showDots ? "true" : undefined}
      >
        <div
          className="domain-switcher__dropdown"
          data-open={dropdownOpen ? "true" : "false"}
        >
          <button
            ref={triggerRef}
            type="button"
            className="domain-switcher__dropdown-trigger"
            data-testid="domain-switcher-dropdown-trigger"
            aria-haspopup="listbox"
            aria-expanded={dropdownOpen}
            aria-controls={dropdownOpen ? dropdownId : undefined}
            aria-label={`Area lens: ${activeLabel}`}
            aria-disabled={pending || undefined}
            onClick={() =>
              dropdownOpen ? setDropdownOpen(false) : openAndFocus()
            }
            onKeyDown={onTriggerKeyDown}
          >
            {showDots && activeArea ? (
              <span
                className="domain-switcher__dot"
                data-area-dot={activeArea.slug}
                style={{ backgroundColor: areaDotColor(activeArea) }}
                aria-hidden="true"
              />
            ) : null}
            <span className="domain-switcher__dropdown-label">
              {activeLabel}
            </span>
            <ChevronDown
              size={12}
              className="domain-switcher__dropdown-chevron"
              aria-hidden="true"
            />
          </button>

          {dropdownOpen ? (
            <div
              id={dropdownId}
              className="domain-switcher__dropdown-menu"
              role="listbox"
              aria-label="Area lens"
              data-testid="domain-switcher-dropdown-menu"
            >
              {dropdownItems.map((item, index) => {
                const selected = item.slug === activeSlug;
                return (
                  <div key={item.slug ?? OVERVIEW_KEY}>
                    {index === 1 ? (
                      <div
                        className="domain-switcher__dropdown-sep"
                        role="separator"
                      />
                    ) : null}
                    <button
                      ref={(el) => {
                        menuItemRefs.current[index] = el;
                      }}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      className={`domain-switcher__dropdown-item${selected ? " is-active" : ""}`}
                      data-testid={`domain-switcher-option-${item.slug ?? "life"}`}
                      onClick={() => pickItem(item.slug)}
                      onKeyDown={(event) => onItemKeyDown(index, event)}
                    >
                      <span className="domain-switcher__dropdown-item-main">
                        {showDots && item.dotColor ? (
                          <span
                            className="domain-switcher__dot"
                            data-area-dot={item.slug ?? undefined}
                            style={{ backgroundColor: item.dotColor }}
                            aria-hidden="true"
                          />
                        ) : null}
                        <span className="domain-switcher__dropdown-item-label">
                          {item.label}
                        </span>
                      </span>
                      {selected ? (
                        <Check
                          size={13}
                          className="domain-switcher__dropdown-check"
                          aria-hidden="true"
                        />
                      ) : null}
                    </button>
                  </div>
                );
              })}
            </div>
          ) : null}
        </div>
        {error ? (
          <span className="domain-switcher__error" role="alert">
            {error}
          </span>
        ) : null}
      </div>
    );
  }

  const initial = (name: string) => name.trim().charAt(0).toUpperCase();
  const lifeIconId = resolveAreaIconId("life", areaIcons, "Life");
  const LifeIcon = AREA_ICON_COMPONENTS[lifeIconId];

  function renderArea(d: (typeof areas)[number]) {
    const selected = lens.kind === "domain" && lens.slug === d.slug;
    const isIcons = recipe.labels === "icons";
    const isInitials = recipe.labels === "initials";
    const areaIconId = resolveAreaIconId(d.slug, areaIcons, d.meta.name);
    const AreaIcon = AREA_ICON_COMPONENTS[areaIconId];
    return (
      <button
        key={d.slug}
        type="button"
        role="radio"
        aria-checked={selected}
        aria-label={isIcons || isInitials ? d.meta.name : undefined}
        title={isIcons || isInitials ? d.meta.name : undefined}
        tabIndex={selected ? 0 : -1}
        aria-disabled={pending || undefined}
        data-area-slug={d.slug}
        data-area-icon={isIcons ? areaIconId : undefined}
        className={`ui-segmented__option${selected ? " is-active" : ""}`}
        ref={(el) => {
          refs.current[d.slug] = el;
        }}
        onClick={() => void onChange(d.slug)}
        onKeyDown={(event) => onKeyDown(d.slug, event)}
      >
        {showDots ? (
          <span
            className="domain-switcher__dot"
            data-area-dot={d.slug}
            style={{ backgroundColor: areaDotColor(d) }}
            aria-hidden="true"
          />
        ) : null}
        {isIcons ? (
          <AreaIcon
            size={14}
            strokeWidth={1.9}
            className="domain-switcher__icon"
            aria-hidden="true"
          />
        ) : isInitials ? (
          <span className="domain-switcher__initial" aria-hidden="true">
            {initial(d.meta.name)}
          </span>
        ) : (
          <span className="domain-switcher__name">{d.meta.name}</span>
        )}
      </button>
    );
  }

  const isIconsMode = recipe.labels === "icons";
  const overviewButton = (
    <button
      type="button"
      role="radio"
      aria-checked={overviewSelected}
      aria-label={isIconsMode ? OVERVIEW_LABEL : undefined}
      title={isIconsMode ? OVERVIEW_LABEL : undefined}
      tabIndex={overviewSelected ? 0 : -1}
      aria-disabled={pending || undefined}
      data-area-slug="life"
      data-area-icon={isIconsMode ? lifeIconId : undefined}
      className={`ui-segmented__option domain-switcher__overview${overviewSelected ? " is-active" : ""}`}
      ref={(el) => {
        refs.current[OVERVIEW_KEY] = el;
      }}
      onClick={() => void onChange(null)}
      onKeyDown={(event) => onKeyDown(null, event)}
    >
      {isIconsMode ? (
        <LifeIcon
          size={14}
          strokeWidth={1.9}
          className="domain-switcher__icon"
          aria-hidden="true"
        />
      ) : (
        <span className="domain-switcher__name">{OVERVIEW_LABEL}</span>
      )}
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
      data-dots={showDots ? "true" : undefined}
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
