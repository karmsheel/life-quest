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
  resolveDomainPickerIndicator,
  resolveDomainPickerLocation,
  type DomainPickerRecipe,
} from "@/lib/themes/theme-file";
import { useVault } from "@/state/VaultProvider";
import { AREA_ICON_COMPONENTS, areaDotColor } from "./area-icons";
import { useDomainLens } from "./useActiveDomain";

const OVERVIEW_KEY = "__overview__";

/** The union lens, as the bar writes it. The stored area name stays "Life". */
const OVERVIEW_LABEL = "LIFE";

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
 *  - stack       vertical stack anchored at the top-left of the page by default
 *  - dropdown    single rectangular picker at the top-left of the title bar
 *
 * `indicator` chooses a mutually exclusive visual mark: `none`, `dots` (colored
 * dots), `icons` (monochrome icons), or `colored-icons` (area-colored icons).
 * Colored dots and icons are never combined.
 */
export function DomainSwitcher() {
  const { snapshot, setLens, booting } = useVault();
  const lens = useDomainLens();
  const choice = useOptionalTheme()?.chrome.domainPicker ?? DEFAULT_DOMAIN_PICKER;
  const recipe = resolveDomainPicker(choice);
  const location = resolveDomainPickerLocation(choice);
  const indicator = resolveDomainPickerIndicator(choice);
  const isIconsMode = recipe.labels === "icons";
  const showDots = !isIconsMode && indicator === "dots";
  const showPrefixIcon =
    !isIconsMode && (indicator === "icons" || indicator === "colored-icons");
  const coloredIcons = indicator === "colored-icons";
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
      const prefix = el.querySelector<HTMLElement>(
        ".domain-switcher__dot, .domain-switcher__icon",
      );
      const gap = prefix
        ? Number.parseFloat(style.columnGap || style.gap || "0") || 0
        : 0;
      const prefixW = prefix ? prefix.getBoundingClientRect().width + gap : 0;
      const text = label ? label.scrollWidth : 0;
      return Math.max(el.getBoundingClientRect().width, text + prefixW + chrome);
    };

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
    indicator,
    location,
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
  const lifeIconId = resolveAreaIconId("life", areaIcons, "Life");
  const LifeIcon = AREA_ICON_COMPONENTS[lifeIconId];

  if (isDropdown) {
    const activeLabel = activeArea ? activeArea.meta.name : OVERVIEW_LABEL;
    const activeSlug = activeArea ? activeArea.slug : null;
    const activeIconId = activeArea
      ? resolveAreaIconId(activeArea.slug, areaIcons, activeArea.meta.name)
      : lifeIconId;
    const ActiveIcon = AREA_ICON_COMPONENTS[activeIconId];
    const activeColor = activeArea ? areaDotColor(activeArea) : "var(--primary)";

    const dropdownItems: Array<{
      slug: string | null;
      label: string;
      dotColor: string | null;
      iconId: ReturnType<typeof resolveAreaIconId>;
      iconColor: string;
    }> = [
      {
        slug: null,
        label: OVERVIEW_LABEL,
        dotColor: null,
        iconId: lifeIconId,
        iconColor: "var(--primary)",
      },
      ...areas.map((d) => ({
        slug: d.slug,
        label: d.meta.name,
        dotColor: areaDotColor(d),
        iconId: resolveAreaIconId(d.slug, areaIcons, d.meta.name),
        iconColor: areaDotColor(d),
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
        data-location={location}
        data-indicator={indicator}
        data-arrangement={recipe.arrangement}
        data-mark={recipe.mark}
        data-labels={recipe.labels}
        data-chips={recipe.chips}
        data-dots={showDots ? "true" : undefined}
        data-colored-icons={coloredIcons ? "true" : undefined}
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
            ) : showPrefixIcon ? (
              <ActiveIcon
                size={13}
                strokeWidth={1.9}
                className="domain-switcher__icon"
                data-area-icon={activeIconId}
                style={coloredIcons ? { color: activeColor } : undefined}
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
                const ItemIcon = AREA_ICON_COMPONENTS[item.iconId];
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
                        ) : showPrefixIcon ? (
                          <ItemIcon
                            size={13}
                            strokeWidth={1.9}
                            className="domain-switcher__icon"
                            data-area-icon={item.iconId}
                            style={
                              coloredIcons
                                ? { color: item.iconColor }
                                : undefined
                            }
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

  function renderArea(d: (typeof areas)[number]) {
    const selected = lens.kind === "domain" && lens.slug === d.slug;
    const isInitials = recipe.labels === "initials";
    const areaIconId = resolveAreaIconId(d.slug, areaIcons, d.meta.name);
    const AreaIcon = AREA_ICON_COMPONENTS[areaIconId];
    const color = areaDotColor(d);
    return (
      <button
        key={d.slug}
        type="button"
        role="radio"
        aria-checked={selected}
        aria-label={isIconsMode || isInitials ? d.meta.name : undefined}
        title={isIconsMode || isInitials ? d.meta.name : undefined}
        tabIndex={selected ? 0 : -1}
        aria-disabled={pending || undefined}
        data-area-slug={d.slug}
        data-area-icon={isIconsMode || showPrefixIcon ? areaIconId : undefined}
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
            style={{ backgroundColor: color }}
            aria-hidden="true"
          />
        ) : showPrefixIcon ? (
          <AreaIcon
            size={13}
            strokeWidth={1.9}
            className="domain-switcher__icon"
            style={coloredIcons ? { color } : undefined}
            aria-hidden="true"
          />
        ) : null}
        {isIconsMode ? (
          <AreaIcon
            size={14}
            strokeWidth={1.9}
            className="domain-switcher__icon"
            style={coloredIcons ? { color } : undefined}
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

  const showLifePrefixIcon = showPrefixIcon && recipe.mark !== "circle";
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
      data-area-icon={isIconsMode || showLifePrefixIcon ? lifeIconId : undefined}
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
          style={coloredIcons ? { color: "var(--primary)" } : undefined}
          aria-hidden="true"
        />
      ) : (
        <>
          {showLifePrefixIcon ? (
            <LifeIcon
              size={13}
              strokeWidth={1.9}
              className="domain-switcher__icon"
              style={coloredIcons ? { color: "var(--primary)" } : undefined}
              aria-hidden="true"
            />
          ) : null}
          <span className="domain-switcher__name">{OVERVIEW_LABEL}</span>
        </>
      )}
    </button>
  );

  return (
    <div
      ref={switcherRef}
      className={switcherClass(recipe)}
      data-mode={choice.mode}
      data-location={location}
      data-indicator={indicator}
      data-arrangement={recipe.arrangement}
      data-mark={recipe.mark}
      data-labels={recipe.labels}
      data-chips={recipe.chips}
      data-dots={showDots ? "true" : undefined}
      data-colored-icons={coloredIcons ? "true" : undefined}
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
