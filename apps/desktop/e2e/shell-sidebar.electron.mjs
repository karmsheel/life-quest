/**
 * Drives the shell sidebar harness in a real Electron window and turns the
 * measurements into `e2e/artifacts/shell-sidebar.{json,png}`.
 *
 * Run with the dev server up (`npm run dev`):
 *
 *   node e2e/shell-sidebar.electron.mjs
 *
 * Exit code 0 = every invariant held. The JSON report is the repeatable
 * artifact: same command, same numbers, no eyeballing the app required. It carries
 * the colour ladder too — night and day, surface ink and luminance — so the
 * "darkest page canvas" claim is a number in a file, not a screenshot to squint at.
 *
 * NOT covered here: whether Windows lets the click through the titlebar's drag
 * band. Synthetic DOM clicks bypass the OS hit test, so the `-webkit-app-region:
 * no-drag` carve-outs — on the raised domain lens and on the sidebar's toggle (the
 * foot is below the band, but the class keeps the carve-out for any placement that
 * puts it back inside one) — are measured as computed style but can only be
 * confirmed by clicking them in the real window. The source-text contract that read
 * the carve-out out of the CSS went with the unit tests.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, nativeTheme } from "electron";

// An occluded window stops painting, and a window that stops painting stops
// firing requestAnimationFrame: a rig that waits on a frame then hangs until its
// watchdog instead of failing, and reports only which step it was on. A rig runs
// hidden beside every other rig in the suite, so it has to keep painting.
app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");

const here = path.dirname(fileURLToPath(import.meta.url));
const artifactsDir = path.join(here, "artifacts");
const url =
  process.env.LIFEQUEST_E2E_URL ?? "http://127.0.0.1:5173/e2e/shell-sidebar.html";
const DEFAULT_SIZE = { width: 1280, height: 900 };

/** Visible lens order: the first half of the areas, LIFE, then the rest. */
function centredLensLabels(areas) {
  const mid = Math.ceil(areas.length / 2);
  return [...areas.slice(0, mid), "LIFE", ...areas.slice(mid)];
}

const SAMPLE = `(() => {
  const box = (el) => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return {
      left: Math.round(r.left),
      top: Math.round(r.top),
      right: Math.round(r.right),
      bottom: Math.round(r.bottom),
      width: Math.round(r.width),
      height: Math.round(r.height)
    };
  };
  const px = (value) => Math.round(parseFloat(value) || 0);
  const root = getComputedStyle(document.documentElement);
  const rail = document.querySelector(".nav-rail");
  const header = document.querySelector(".nav-rail__header");
  // The lockup's own box: the reference for the header's centring claim and for
  // the air above it down to the wing switcher.
  const railBrand = document.querySelector(".nav-rail__brand");
  // The lockup is the rail's second collapse control: the mark itself is the
  // button, so the header's one control is measured through it.
  const brandToggle = document.querySelector(".nav-rail__brand-button");
  // Only controls that are actually drawn: the thin rail keeps the lockup's
  // button in the DOM but hides it, and a hidden button is not a row's control.
  const controls = header
    ? Array.from(
        header.querySelectorAll("button, a, input, select, [role=button]"),
      ).filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      })
    : [];
  const titlebar = document.querySelector(".window-titlebar");
  const leading = document.querySelector(".window-titlebar__leading");
  // The domain lens, raised into the window's strip. It replaced the sheet's
  // .top-bar; the retired selector is queried here only to prove it is gone.
  const lens = document.querySelector(".window-titlebar__lens");
  const main = document.querySelector(".shell__main");
  const shellContent = document.querySelector(".shell__content");
  const legacyTopBar = Boolean(document.querySelector(".top-bar"));
  // Where the rail's own column ends and where the trailing cluster begins: the
  // lens is centred between those two edges, so they are the claim it is read
  // against — not the rail on its own.
  const railBoxNow = rail ? rail.getBoundingClientRect() : null;
  const lensBoxNow = lens ? lens.getBoundingClientRect() : null;
  const trailing = document.querySelector(".window-titlebar__trailing");
  const trailingBoxNow = trailing ? trailing.getBoundingClientRect() : null;
  /** One pseudo-element's painted box and fill, as Chromium computes it. */
  const pseudo = (el, which) => {
    if (!el) return null;
    const style = getComputedStyle(el, which);
    return {
      content: style.content,
      display: style.display,
      backgroundImage: style.backgroundImage,
      width: style.width,
      height: style.height,
      bottom: style.bottom,
      left: style.left,
      right: style.right
    };
  };
  // Round 2: the vault chip left the titlebar for the rail's foot. The old
  // selector is queried only to prove that nothing renders it any more.
  const titlebarVault = document.querySelector(".window-titlebar__vault");
  const railVault = document.querySelector(".nav-rail__vault");
  const foot = document.querySelector('.nav-rail__foot[data-nav-group="footer"]');
  const railToggle = document.querySelector(".nav-rail .nav-toggle");
  // The reported bug's second toggle: queried only to prove that it no longer
  // exists in EITHER state — the rail keeps its own toggle in its foot.
  const titlebarToggle = document.querySelector(".window-titlebar__nav-toggle");
  const chats = document.querySelector(".chats-rail");
  // The divider directly above the chats: it belongs to the wide rail's middle
  // section and must leave with it when the rail narrows.
  const chatsDivider = document.querySelector(".nav-rail__divider--chats");
  // Every text label in the rail, and every row that carries one. A thin rail
  // hides the labels; it must not hide the rows, their icons or their names.
  const railLabels = Array.from(document.querySelectorAll(".nav-rail__label"));
  const navRows = Array.from(document.querySelectorAll(".nav-rail__link"));
  const chat = document.querySelector(".chat-panel");
  const dockActions = document.querySelector(".chat-panel__actions");
  const chatHeader = document.querySelector(".chat-panel__header");
  const chatStrip = document.querySelector(".chat-panel__tabs");
  // The thread's name row is the name itself now, not a band and not a box: plain
  // neutral-gray text hung flush off the tab strip, with no outline and no
  // pencil. Measured beside the row so "name, not band" can be read off two boxes
  // instead of one, and its ink is compared with the dock's muted token — the
  // quiet ink a role label wears — so a regression back to bright --fg is caught.
  const chatChip = document.querySelector('[data-testid="chat-name-chip"]');
  const chatHeaderLabel = document.querySelector(
    ".chat-panel__header--thread .chat-panel__heading--thread",
  );
  // Resolve the dock's quiet ink through a probe: the name must wear --muted,
  // not the transcript's --fg, and the theme may spell either as a nested var.
  const mutedProbe = document.createElement("span");
  mutedProbe.style.color = "var(--muted)";
  document.body.appendChild(mutedProbe);
  const mutedColor = getComputedStyle(mutedProbe).color;
  mutedProbe.remove();
  const shell = document.querySelector(".shell");
  const wings = document.querySelector(".nav-rail__wings");
  const wingsBand = document.querySelector(".nav-rail__wings-band");
  const wingRows = document.querySelector(".nav-rail__section--wing");
  const domainSwitcher = document.querySelector(".window-titlebar__lens .domain-switcher");
  const lensTabsEl = lens ? lens.querySelector(".domain-switcher__tabs") : null;
  const titlebarHeight = px(root.getPropertyValue("--window-titlebar-height"));
  // The height of the rail's wing-switcher band — the 44px the page gave back.
  // (The dock's tab strip is the same height but no longer level with it: the
  // rail's header now holds the band below its own inset.) Measured through a
  // probe box, not rounded from the token text: --shell-topbar-height is 2.75rem,
  // and parseFloat on that string is 2.75, not 44.
  const measureHeight = (value) => {
    const probe = document.createElement("div");
    probe.style.cssText = "position:absolute;left:-9999px;top:0;width:0;height:" + value;
    document.body.appendChild(probe);
    const measured = probe.offsetHeight;
    probe.remove();
    return measured;
  };
  const topbarHeight = measureHeight("var(--shell-topbar-height)");
  const titlebarNavCollapsed = titlebar
    ? titlebar.getAttribute("data-nav-collapsed")
    : null;

  // The inks and fills the chrome is compared against, read through a probe so
  // a color-mix() or a skin-specific serialisation still compares as the
  // computed colour. The accent ink is the brand; the muted ink and the subtle
  // fill are the vault chip's quiet neutral pair — the rail's mid ink and its
  // soft surface.
  const probeStyle = (property, value) => {
    const probe = document.createElement("span");
    probe.style.cssText = "position:absolute;left:-9999px;top:0";
    probe.style[property] = value;
    document.body.appendChild(probe);
    const computed =
      property === "color"
        ? getComputedStyle(probe).color
        : getComputedStyle(probe).backgroundColor;
    probe.remove();
    return computed;
  };
  const accent = probeStyle("color", "var(--accent)");
  const muted = probeStyle("color", "var(--muted)");
  const bgSubtle = probeStyle("background", "var(--bg-subtle)");

  // Read a track width from a token rather than assuming a pixel value: the rail
  // is 16rem wide when expanded and one icon column (3.5rem) when collapsed, and
  // the rig names the column the shell actually gave it. A hard-coded 56 here
  // would pass even if the CSS never read the collapsed token.
  const measure = (width) => {
    const probe = document.createElement("div");
    probe.style.cssText = "position:absolute;left:-9999px;top:0;height:0;width:" + width;
    document.body.appendChild(probe);
    const value = probe.offsetWidth;
    probe.remove();
    return value;
  };
  const track = measure("var(--shell-nav-width)");
  const collapsedTrack = measure("var(--shell-nav-width-collapsed)");

  // Who owns the window's top-left corner right now: the point titlebar text
  // would collide with if nothing had stepped aside. Measured at the CURRENT
  // rail's half-width — a thin rail is only 56px wide, so the expanded track's
  // midpoint would land in the sheet and read the wrong pane.
  const cornerEl = document.elementFromPoint(
    Math.round((railBoxNow ? railBoxNow.width : track) / 2),
    Math.round(titlebarHeight / 2)
  );

  return {
    viewport: { width: window.innerWidth, height: window.innerHeight },
    tokens: {
      track,
      collapsedTrack,
      frame: px(root.getPropertyValue("--shell-frame")),
      titlebarHeight,
      topbarHeight,
      radiusSm: root.getPropertyValue("--radius-sm").trim()
    },
    theme: {
      dataTheme: document.documentElement.getAttribute("data-theme"),
      skin: document.documentElement.getAttribute("data-skin"),
      canvasBase: root.getPropertyValue("--canvas-base").trim(),
      // The same token through the engine's own colour resolution: a skin may
      // spell the mat in a wide-gamut colour, and the rail's computed fill then
      // serialises as color(srgb …) rather than the token's hex.
      canvasBaseBackground: probeStyle("background", "var(--canvas-base)"),
      accent,
      muted,
      bgSubtle,
      titlebarBg: root.getPropertyValue("--titlebar-bg").trim(),
      background: root.getPropertyValue("--background").trim(),
      card: root.getPropertyValue("--card").trim(),
      bgPanel: root.getPropertyValue("--bg-panel").trim(),
      mutedSurface: root.getPropertyValue("--muted-surface").trim()
    },
    cards: Object.fromEntries(
      Array.from(document.querySelectorAll("[data-probe]")).map((el) => [
        el.getAttribute("data-probe"),
        getComputedStyle(el).backgroundColor
      ])
    ),
    dockActions: dockActions
      ? getComputedStyle(dockActions).backgroundColor
      : null,
    rail: rail
      ? {
          box: box(rail),
          marginTop: getComputedStyle(rail).marginTop,
          marginLeft: getComputedStyle(rail).marginLeft,
          marginBottom: getComputedStyle(rail).marginBottom,
          borderRightWidth: getComputedStyle(rail).borderRightWidth,
          borderTopWidth: getComputedStyle(rail).borderTopWidth,
          borderBottomWidth: getComputedStyle(rail).borderBottomWidth,
          borderLeftWidth: getComputedStyle(rail).borderLeftWidth,
          borderRadius: getComputedStyle(rail).borderRadius,
          background: getComputedStyle(rail).backgroundColor,
          backdropFilter: getComputedStyle(rail).backdropFilter,
          scrollTop: rail.scrollTop,
          scrollHeight: rail.scrollHeight,
          clientHeight: rail.clientHeight
        }
      : null,
    railDisplay: rail ? getComputedStyle(rail).display : null,
    header: header
      ? {
          box: box(header),
          background: getComputedStyle(header).backgroundColor,
          appRegion: getComputedStyle(header).getPropertyValue("-webkit-app-region"),
          controls: controls.map((el) => ({
            tag: el.tagName.toLowerCase(),
            label: el.getAttribute("aria-label"),
            title: el.getAttribute("title")
          })),
          // The build number's new home: a slot under the centred lockup, the
          // header's second line. Wide it is on screen (the badge is the header's
          // second control); thin the slot is display:none with it, and the
          // emblem the collapsed footer puts in the header is the only control.
          version: (() => {
            const el = header.querySelector(".nav-rail__version");
            if (!el) return null;
            const badge = el.querySelector(".update-badge");
            return {
              box: box(el),
              display: getComputedStyle(el).display,
              flexDirection: getComputedStyle(el).flexDirection,
              badge: badge
                ? {
                    tag: badge.tagName.toLowerCase(),
                    box: box(badge),
                    text: (badge.textContent || "").trim(),
                    label: badge.getAttribute("aria-label"),
                    display: getComputedStyle(badge).display,
                    inHeader: Boolean(header.contains(badge)),
                    inSlot: Boolean(el.contains(badge))
                  }
                : null
            };
          })()
        }
      : null,
    // The lockup's box: the reference for the header's equal-inset claims. The
    // space above it, the space beside it and the space under it to the wing
    // switcher are all read off this box, not off a token, so the three numbers
    // answer to each other.
    railBrand: box(railBrand),
    brandToggle: brandToggle
      ? {
          label: brandToggle.getAttribute("aria-label"),
          box: box(brandToggle),
          display: getComputedStyle(brandToggle).display,
          ariaExpanded: brandToggle.getAttribute("aria-expanded"),
          ariaControls: brandToggle.getAttribute("aria-controls"),
          title: brandToggle.getAttribute("title"),
          // The mark really is inside the button, not beside it.
          hasLogo: Boolean(brandToggle.querySelector(".lifequest-logo")),
          // Resting fill: transparent. The pointer is the mark's only hover cue.
          background: getComputedStyle(brandToggle).backgroundColor,
          appRegion: getComputedStyle(brandToggle).getPropertyValue("-webkit-app-region")
        }
      : null,
    railToggle: railToggle
      ? {
          label: railToggle.getAttribute("aria-label"),
          box: box(railToggle),
          // The rail's toggle is the only collapse control at either width, so
          // its own state pair is measured rather than a titlebar stand-in's.
          ariaExpanded: railToggle.getAttribute("aria-expanded"),
          ariaControls: railToggle.getAttribute("aria-controls"),
          // Lucide names the icon in the svg's class list; the thin rail's
          // control is the studio's pure Q emblem instead, so that is reported
          // beside it rather than inferred from the label.
          icon: (() => {
            const svg = railToggle.querySelector("svg");
            return svg ? svg.getAttribute("class") || "" : null;
          })(),
          hasEmblem: Boolean(railToggle.querySelector(".lifequest-emblem")),
          appRegion: getComputedStyle(railToggle).getPropertyValue("-webkit-app-region"),
          // The toggle is the last visible control in the rail now: it closes the
          // sidebar's foot, so no button or link after it may still be on screen.
          isLastControl: (() => {
            if (!rail) return false;
            const visible = Array.from(
              rail.querySelectorAll("button, a, [role=button]")
            ).filter((el) => {
              const r = el.getBoundingClientRect();
              return r.width > 0 && r.height > 0;
            });
            return visible.length > 0 && visible[visible.length - 1] === railToggle;
          })()
        }
      : null,
    titlebarToggle: titlebarToggle
      ? {
          label: titlebarToggle.getAttribute("aria-label"),
          box: box(titlebarToggle)
        }
      : null,
    titlebarClass: titlebar ? titlebar.className : null,
    firstLink: box(document.querySelector(".nav-rail__link")),
    wingSection: box(document.querySelector(".nav-rail__section--wing")),
    bottomSection: box(document.querySelector(".nav-rail__section--bottom")),
    titlebar: box(titlebar),
    leading: box(leading),
    // The trailing cluster the tab's centre line is measured against.
    trailing: box(trailing),
    // Negative regression claim: the chip is not in the titlebar any more.
    titlebarVault: titlebarVault
      ? { box: box(titlebarVault), text: (titlebarVault.textContent || "").trim() }
      : null,
    // The rail's foot: one row now. The row carries the Log, the vault chip and
    // — while the rail is wide — the square collapse toggle at its trailing end.
    // The old caption row is gone from the DOM: the build number lives under the
    // lockup in the header, so the foot's second row is sampled only to prove it
    // renders nowhere. Thin, the same row stacks instead of gaining a row.
    foot: foot
      ? {
          box: box(foot),
          display: getComputedStyle(foot).display,
          flexDirection: getComputedStyle(foot).flexDirection,
          children: Array.from(foot.children).map((el) => ({
            tag: el.tagName.toLowerCase(),
            className: typeof el.className === "string" ? el.className : "",
            box: box(el)
          })),
          footRow: (() => {
            const el = foot.querySelector(".nav-rail__foot-row");
            return el ? box(el) : null;
          })(),
          footRowDirection: (() => {
            const el = foot.querySelector(".nav-rail__foot-row");
            return el ? getComputedStyle(el).flexDirection : null;
          })(),
          // Negative claim: the caption row left the DOM with the build number.
          // A foot that still renders one is the old arrangement, not this one.
          meta: (() => {
            const el = foot.querySelector(".nav-rail__meta");
            return el
              ? { box: box(el), display: getComputedStyle(el).display }
              : null;
          })(),
          // The wide foot's square control: inside the foot row, to the right of
          // the vault chip. Thin, NavRail renders no .nav-rail__collapse here
          // (the expand emblem moves up to the header), so this is null.
          collapse: (() => {
            const el = foot.querySelector(".nav-rail__collapse");
            if (!el) return null;
            return {
              box: box(el),
              label: el.getAttribute("aria-label"),
              inFootRow: Boolean(el.closest(".nav-rail__foot-row"))
            };
          })(),
          logRow: box(foot.querySelector(".nav-rail__link"))
        }
      : null,
    // The vault chip's new home. Every claim the titlebar chip used to carry is
    // made here instead: its full name, its quiet neutral fill, its dialog, and
    // — in the thin rail — the initials-only mark that keeps it in the icon
    // column.
    vaultChip: railVault
      ? {
          box: box(railVault),
          tag: railVault.tagName.toLowerCase(),
          title: railVault.getAttribute("title"),
          ariaLabel: railVault.getAttribute("aria-label"),
          haspopup: railVault.getAttribute("aria-haspopup"),
          ariaExpanded: railVault.getAttribute("aria-expanded"),
          background: getComputedStyle(railVault).backgroundColor,
          color: getComputedStyle(railVault).color,
          radius: getComputedStyle(railVault).borderRadius,
          name: (() => {
            const el = railVault.querySelector(".nav-rail__vault-name");
            return el
              ? { text: (el.textContent || "").trim(), display: getComputedStyle(el).display }
              : null;
          })(),
          initials: (() => {
            const el = railVault.querySelector(".nav-rail__vault-initials");
            return el
              ? { text: (el.textContent || "").trim(), display: getComputedStyle(el).display }
              : null;
          })(),
          chevronDisplay: (() => {
            const el = railVault.querySelector(".nav-rail__vault-chevron");
            return el ? getComputedStyle(el).display : null;
          })(),
          inRail: Boolean(rail && rail.contains(railVault)),
          inFoot: Boolean(foot && foot.contains(railVault)),
          // The chip is the last visible control in the rail: no button or link
          // after it may still be on screen. That is what makes it the foot.
          isLastControl: (() => {
            if (!rail) return false;
            const visible = Array.from(
              rail.querySelectorAll("button, a, [role=button]")
            ).filter((el) => {
              const r = el.getBoundingClientRect();
              return r.width > 0 && r.height > 0;
            });
            return visible.length > 0 && visible[visible.length - 1] === railVault;
          })()
        }
      : null,
    legacyBrand: Boolean(
      document.querySelector(".window-titlebar__brand") ||
        document.querySelector(".window-titlebar__logo") ||
        document.querySelector(".window-titlebar__label")
    ),
    leadingText: (leading?.textContent || "").trim(),
    // Which arrangement the shell is in, and the tracks it actually laid out:
    // the collapse narrows the first track, it does not remove a pane.
    shellClass: shell ? shell.className : null,
    shellNavCollapsed: Boolean(shell?.classList.contains("shell--nav-collapsed")),
    titlebarBackground: titlebar
      ? getComputedStyle(titlebar).backgroundColor
      : null,
    // The chats section, inside the one wide sidebar: between the wing's rows
    // and the governed shelf at the foot. A thin rail hides the whole section —
    // and the divider above it — rather than squeezing it into the icon column.
    chats: chats
      ? {
          box: box(chats),
          display: getComputedStyle(chats).display,
          inRail: Boolean(rail && rail.contains(chats)),
          title: (chats.querySelector(".chats-rail__title")?.textContent || "").trim(),
          newChat: Boolean(chats.querySelector(".chats-rail__new")),
          scrollRegion: getComputedStyle(chats.querySelector(".chats-rail__list")).overflowY
        }
      : null,
    chatsDivider: chatsDivider
      ? {
          display: getComputedStyle(chatsDivider).display,
          box: box(chatsDivider)
        }
      : null,
    // The rail's text labels and its rows. The collapse hides the labels and
    // keeps the rows, so both are measured separately: a rail that hid the rows
    // too would leave an empty column and still pass a label-only claim.
    railLabels: {
      count: railLabels.length,
      display: railLabels.length ? getComputedStyle(railLabels[0]).display : null
    },
    railRows: navRows.map((row) => {
      const label = row.querySelector(".nav-rail__label");
      const svg = row.querySelector("svg");
      return {
        title: row.getAttribute("title"),
        ariaLabel: row.getAttribute("aria-label"),
        label: (label?.textContent || "").trim(),
        labelDisplay: label ? getComputedStyle(label).display : null,
        icon: svg ? svg.getAttribute("class") || "" : null,
        iconBox: box(svg),
        badge: Boolean(row.querySelector(".nav-rail__badge")),
        justifyContent: getComputedStyle(row).justifyContent,
        box: box(row)
      };
    }),
    // The glyph a built-in dashboard card wears beside its heading, read off the
    // shipping BuiltInBadge the harness mounts. The rail's Dashboard row must wear
    // this same class — the claim is "same icon", not "an icon named blocks".
    builtInBadgeIcon: (() => {
      const svg = document.querySelector('[data-probe="builtin-badge"] svg');
      return svg ? svg.getAttribute("class") || "" : null;
    })(),
    main: box(main),
    // The page ink, resolved through the token: the sheet is deliberately
    // transparent now (the tray paints the canvas and the scene sits on it), so
    // reading the shell-main pane's own background would measure transparency.
    mainBackground: probeStyle("background", "var(--background)"),
    // The sheet's first element child: the page column, not a band. A .top-bar
    // still at the top of the sheet would show up here instead.
    mainFirstChild: main
      ? {
          tag: main.firstElementChild
            ? main.firstElementChild.tagName.toLowerCase()
            : null,
          className:
            main.firstElementChild &&
            typeof main.firstElementChild.className === "string"
              ? main.firstElementChild.className
              : ""
        }
      : null,
    // Negative regression claim: the retired top bar is gone from the DOM, not
    // merely restyled.
    legacyTopBar,
    // data-nav-collapsed on the strip is what moves the lens with the rail, so
    // the rig reads it off the header rather than inferring the state from a box.
    titlebarNavCollapsed,
    // The domain tab raised into the window's strip: its box, its page ink, its
    // no-drag carve-out, the two page-coloured fillets at its bottom corners, the
    // rounded top corners that match them, and the two gaps that hold it clear of
    // the rail and of the trailing cluster.
    lens: lens
      ? {
          box: box(lens),
          background: getComputedStyle(lens).backgroundColor,
          appRegion: getComputedStyle(lens).getPropertyValue("-webkit-app-region"),
          inTitlebar: Boolean(titlebar && titlebar.contains(lens)),
          firstChild: Boolean(titlebar && titlebar.firstElementChild === lens),
          fromRail:
            lensBoxNow && railBoxNow
              ? Math.round(lensBoxNow.left - railBoxNow.right)
              : null,
          toTrailing:
            lensBoxNow && trailingBoxNow
              ? Math.round(trailingBoxNow.left - lensBoxNow.right)
              : null,
          borderTopLeftRadius: getComputedStyle(lens).borderTopLeftRadius,
          borderTopRightRadius: getComputedStyle(lens).borderTopRightRadius,
          borderBottomLeftRadius: getComputedStyle(lens).borderBottomLeftRadius,
          borderBottomRightRadius: getComputedStyle(lens).borderBottomRightRadius,
          before: pseudo(lens, "::before"),
          after: pseudo(lens, "::after")
        }
      : null,
    // The page column under the strip: its top is the reclaimed edge (32px, where
    // the retired band's 44px used to sit).
    shellContent: box(shellContent),
    // The real switcher inside the lens, and the band it is set into. The outer
    // .ui-segmented frame is gone inside the tab; the fill and the active tab's
    // line are what still make it read as a control.
    lensTabs: lensTabsEl
      ? (() => {
          const style = getComputedStyle(lensTabsEl);
          const active = lensTabsEl.querySelector(".ui-segmented__option.is-active");
          return {
            selector: ".window-titlebar__lens .domain-switcher__tabs",
            box: box(lensTabsEl),
            borderTopWidth: style.borderTopWidth,
            borderRightWidth: style.borderRightWidth,
            borderBottomWidth: style.borderBottomWidth,
            borderLeftWidth: style.borderLeftWidth,
            borderTopLeftRadius: style.borderTopLeftRadius,
            borderTopRightRadius: style.borderTopRightRadius,
            borderBottomLeftRadius: style.borderBottomLeftRadius,
            borderBottomRightRadius: style.borderBottomRightRadius,
            background: style.backgroundColor,
            activeBorderWidth: active
              ? getComputedStyle(active).borderTopWidth
              : null,
            activeBackground: active
              ? getComputedStyle(active).backgroundColor
              : null,
            optionCount: lensTabsEl.querySelectorAll(".ui-segmented__option")
              .length
          };
        })()
      : null,
    domainLens: domainSwitcher
      ? {
          box: box(domainSwitcher),
          inLens: Boolean(lens && lens.contains(domainSwitcher)),
          labels: Array.from(
            domainSwitcher.querySelectorAll(".ui-segmented__option")
          ).map((el) => (el.textContent || "").trim()),
          optionCount: domainSwitcher.querySelectorAll(".ui-segmented__option")
            .length,
          // The compacted control must fit inside the strip rather than pushing
          // the band open: its own height is the number that proves it.
          height:
            domainSwitcher.getBoundingClientRect().height
        }
      : null,
    // The first-run band: with fewer than two unlocked areas the lens is not a
    // control at all — one inert word, "Life", centred in the same tab and the
    // same height as the segmented control it replaces. Measured separately so
    // "quiet" cannot be satisfied by a control that merely lost its options.
    quietLens: (() => {
      const quietEl = lens ? lens.querySelector(".domain-switcher--quiet") : null;
      const lifeEl = quietEl ? quietEl.querySelector(".domain-switcher__life") : null;
      if (!quietEl || !lensBoxNow) return null;
      const quietBox = quietEl.getBoundingClientRect();
      return {
        text: (lifeEl ? lifeEl.textContent : "").trim(),
        box: box(quietEl),
        inLens: Boolean(lens && lens.contains(quietEl)),
        // The word must sit on the tab's own centre line, not against one edge.
        offsetFromLensCentreX: Math.round(
          quietBox.left + quietBox.width / 2 - (lensBoxNow.left + lensBoxNow.right) / 2,
        ),
        height: quietBox.height,
        gapAbove: Math.round(quietBox.top - lensBoxNow.top),
        gapBelow: Math.round(lensBoxNow.bottom - quietBox.bottom)
      };
    })(),
    // A negative claim for the quiet state: the segmented control is absent,
    // not merely empty. Read on every sample so the mode cannot pass by mismatch.
    lensHasTabs: Boolean(lensTabsEl),
    // The rail's first level: the five-wing switcher, in a band of its own above
    // the active wing's pages, under the window strip. Wide, the control is
    // horizontal; thin, it turns vertical and stays in the icon column — the
    // wings must never leave the operator's reach.
    wingsBand: wingsBand
      ? {
          box: box(wingsBand),
          display: getComputedStyle(wingsBand).display,
          borderBottomWidth: getComputedStyle(wingsBand).borderBottomWidth
        }
      : null,
    wingSwitcher: wings
      ? {
          box: box(wings),
          inRail: Boolean(rail && rail.contains(wings)),
          role: wings.getAttribute("role"),
          ariaLabel: wings.getAttribute("aria-label"),
          labels: Array.from(
            wings.querySelectorAll(".ui-segmented__option")
          ).map((el) => (el.textContent || "").trim()),
          active:
            (
              (
                wings.querySelector('.ui-segmented__option[aria-checked="true"]') ??
                wings.querySelector(".ui-segmented__option.is-active")
              )?.textContent || ""
            ).trim() || null,
          optionCount: wings.querySelectorAll(".ui-segmented__option").length,
          // The collapsed band turns the segmented control vertical; the option
          // boxes prove the five tabs really stack in the icon column rather
          // than merely having a column flex-direction.
          flexDirection: getComputedStyle(wings).flexDirection,
          // The switcher is a square block set inside the rail's own padding, and
          // its options must not crowd their words: both are read off the
          // shipping control rather than inferred from the stylesheet. The frame
          // is also the control's only outline — every tab's border is transparent
          // (the active tab is marked by its raised fill), so the measured frame
          // line must be the one and only line in the block.
          borderRadius: getComputedStyle(wings).borderRadius,
          borderTopWidth: getComputedStyle(wings).borderTopWidth,
          borderTopColor: getComputedStyle(wings).borderTopColor,
          background: getComputedStyle(wings).backgroundColor,
          padding: (() => {
            const style = getComputedStyle(wings);
            return {
              top: parseFloat(style.paddingTop),
              right: parseFloat(style.paddingRight),
              bottom: parseFloat(style.paddingBottom),
              left: parseFloat(style.paddingLeft)
            };
          })(),
          options: Array.from(
            wings.querySelectorAll(".ui-segmented__option")
          ).map((el) => {
            const style = getComputedStyle(el);
            return {
              label: (el.textContent || "").trim(),
              active:
                el.getAttribute("aria-checked") === "true" ||
                el.classList.contains("is-active"),
              box: box(el),
              borderRadius: style.borderRadius,
              borderTopWidth: style.borderTopWidth,
              borderTopColor: style.borderTopColor,
              background: style.backgroundColor,
              padding: {
                top: parseFloat(style.paddingTop),
                right: parseFloat(style.paddingRight),
                bottom: parseFloat(style.paddingBottom),
                left: parseFloat(style.paddingLeft)
              },
              // A word wider than the option's content box overflows its rule;
              // the numbers say whether the label really fits.
              scrollWidth: el.scrollWidth,
              clientWidth: el.clientWidth
            };
          })
        }
      : null,
    wingRows: wingRows
      ? Array.from(wingRows.querySelectorAll(".nav-rail__link")).map((a) => ({
          label: (a.querySelector(".nav-rail__label")?.textContent || "").trim(),
          href: a.getAttribute("href"),
          active: a.classList.contains("nav-rail__link--active")
        }))
      : [],
    chatHeader: chatHeader
      ? {
          box: box(chatHeader),
          borderBottomWidth: getComputedStyle(chatHeader).borderBottomWidth,
          borderBottomColor: getComputedStyle(chatHeader).borderBottomColor,
          background: getComputedStyle(chatHeader).backgroundColor
        }
      : null,
    // The name the row carries: the name's own text, as a button, with no box
    // around it. The label's own font size is recorded because the name's type is
    // one step down from the old band's; the row is the name's parent and still
    // starts at the strip's bottom edge. Its ink and outline are recorded so the
    // "quiet gray, no outline" contract is read back from the engine, not the CSS.
    chatChip: chatChip
      ? {
          box: box(chatChip),
          display: getComputedStyle(chatChip).display,
          borderTopWidth: getComputedStyle(chatChip).borderTopWidth,
          borderRightWidth: getComputedStyle(chatChip).borderRightWidth,
          borderBottomWidth: getComputedStyle(chatChip).borderBottomWidth,
          borderLeftWidth: getComputedStyle(chatChip).borderLeftWidth,
          backgroundColor: getComputedStyle(chatChip).backgroundColor,
          color: getComputedStyle(chatChip).color,
          mutedColor,
          tagName: chatChip.tagName.toLowerCase(),
          role: chatChip.getAttribute("role"),
          label: chatHeaderLabel
            ? {
                text: (chatHeaderLabel.textContent || "").trim(),
                fontSizePx: parseFloat(getComputedStyle(chatHeaderLabel).fontSize)
              }
            : null
        }
      : null,
    // The strip that replaced the header as the dock's top band: the tabs lead
    // the panel and the name row sits directly under them.
    chatStrip: chatStrip
      ? {
          box: box(chatStrip),
          borderBottomWidth: getComputedStyle(chatStrip).borderBottomWidth,
          background: getComputedStyle(chatStrip).backgroundColor
        }
      : null,
    sheet: main
      ? {
          box: box(main),
          borderRadius: getComputedStyle(main).borderRadius,
          borderTopLeftRadius: getComputedStyle(main).borderTopLeftRadius,
          borderTopRightRadius: getComputedStyle(main).borderTopRightRadius,
          borderBottomRightRadius: getComputedStyle(main).borderBottomRightRadius,
          borderBottomLeftRadius: getComputedStyle(main).borderBottomLeftRadius,
          borderTopWidth: getComputedStyle(main).borderTopWidth,
          borderRightWidth: getComputedStyle(main).borderRightWidth,
          borderBottomWidth: getComputedStyle(main).borderBottomWidth,
          borderLeftWidth: getComputedStyle(main).borderLeftWidth,
          background: getComputedStyle(main).backgroundColor,
          boxShadow: getComputedStyle(main).boxShadow
        }
      : null,
    chat: chat
      ? {
          box: box(chat),
          borderRadius: getComputedStyle(chat).borderRadius,
          borderTopWidth: getComputedStyle(chat).borderTopWidth,
          borderRightWidth: getComputedStyle(chat).borderRightWidth,
          borderBottomWidth: getComputedStyle(chat).borderBottomWidth,
          borderLeftWidth: getComputedStyle(chat).borderLeftWidth,
          background: getComputedStyle(chat).backgroundColor,
          backdropFilter: getComputedStyle(chat).backdropFilter,
          boxShadow: getComputedStyle(chat).boxShadow,
          marginRight: getComputedStyle(chat).marginRight,
          marginBottom: getComputedStyle(chat).marginBottom
        }
      : null,
    shell: shell
      ? {
          className: shell.className,
          gridTemplateColumns: getComputedStyle(shell).gridTemplateColumns,
          // The first track as laid out. The collapse must change THIS number
          // from the expanded track to the icon column, and leave the others.
          gridColumns: getComputedStyle(shell).gridTemplateColumns
            .split(" ")
            .filter(Boolean)
            .map((value) => Math.round(parseFloat(value))),
          gap: getComputedStyle(shell).gap,
          box: box(shell)
        }
      : null,
    corner: cornerEl
      ? {
          tag: cornerEl.tagName.toLowerCase(),
          className: typeof cornerEl.className === "string" ? cornerEl.className : "",
          insideRail: Boolean(rail && rail.contains(cornerEl)),
          insideTitlebar: Boolean(titlebar && titlebar.contains(cornerEl))
        }
      : null,
    overflow: {
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth
    }
  };
})()`;

const failures = [];
const check = (label, condition, detail) => {
  if (!condition) failures.push(`${label}: ${detail}`);
  return Boolean(condition);
};

/**
 * The last step the rig reached.
 *
 * A throw anywhere inside the run leaves `report` as the catch branch, so without
 * this the failure reads as a bare "Script failed to execute" with no indication
 * of which evaluation produced it — which is a bisect instead of a diagnosis.
 */
let step = "start";
const at = (name) => {
  step = name;
};

/**
 * One computed colour as rounded 0–255 channels, whichever serialisation
 * Chromium chose: `rgb()/rgba()` for a token, `color(srgb r g b)` for a
 * color-mix() surface (the scene veil on the rail and the dock is such a mix).
 * Rounding matters: the same colour read through a token and through a mix must
 * collapse to the same integers, or a luminance compare drifts by 1e-8.
 */
const channels = (color) => {
  const text = String(color ?? "").trim();
  let match = /^rgba?\(([^)]+)\)$/.exec(text);
  if (match) {
    const parts = match[1].split(/[,/\s]+/).filter(Boolean).map(Number);
    if (parts.length < 3 || parts.slice(0, 3).some(Number.isNaN)) return null;
    return [
      Math.round(parts[0]),
      Math.round(parts[1]),
      Math.round(parts[2]),
      parts[3] ?? 1,
    ];
  }
  match = /^color\(srgb\s+([^)]+)\)$/.exec(text);
  if (match) {
    const parts = match[1].split(/[/\s]+/).filter(Boolean).map(Number);
    if (parts.length < 3 || parts.slice(0, 3).some(Number.isNaN)) return null;
    return [
      Math.round(parts[0] * 255),
      Math.round(parts[1] * 255),
      Math.round(parts[2] * 255),
      parts[3] ?? 1,
    ];
  }
  return null;
};

/** Same colour, whatever form each side serialised to. */
const sameColor = (a, b) => {
  const left = channels(a);
  const right = channels(b);
  return Boolean(left && right) &&
    left.every((value, index) =>
      index < 3 ? value === right[index] : Math.abs(value - right[index]) < 0.01,
    );
};

/** A "highlighted" chip paints a real fill — any alpha above a rounding crumb,
 *  and not the surface behind it. */
const isHighlighted = (color) => {
  const value = channels(color);
  return Boolean(value) && (value[3] ?? 1) > 0.05;
};

/**
 * WCAG relative luminance of a computed colour, 0 = black, 1 = white.
 * The ladder is an ordering claim, so it is asserted on gamma-corrected numbers
 * rather than on the strings — a skin is free to move the inks as long as the
 * order holds. Reads both serialisations through `channels()`.
 */
const luminance = (color) => {
  const value = channels(color);
  if (!value) return Number.NaN;
  const [r, g, b] = value.slice(0, 3).map((part) => part / 255);
  const linear = (c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
};

/**
 * The `rgb()` Chromium computes for one of the palette's `#rrggbb` tokens, so a
 * token read off `<html>` can be compared with a computed background without
 * guessing at its serialisation. Any other token text — a `color-mix()` a skin
 * never resolved, for instance — is returned untouched and will simply not match.
 */
const rgbOf = (hex) => {
  const clean = (hex ?? "").trim().replace(/^#/, "");
  if (!/^[0-9a-f]{6}$/i.test(clean)) return hex ?? null;
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(clean.slice(i, i + 2), 16));
  return `rgb(${r}, ${g}, ${b})`;
};

/**
 * Whether a computed `background-image` paints `ink` — the page canvas, in the
 * fillets' case. The gradient's stops serialise as their own colour strings
 * (`rgb(...)`/`rgba(...)`/`color(...)`), so the ink is looked for among them rather
 * than substring-matched against the whole gradient (whose stop positions would
 * make a naive `includes` pass on geometry alone).
 */
const gradientPaints = (image, ink) => {
  if (!image || !ink || image === "none") return false;
  const stops = String(image).match(/rgba?\([^)]*\)|color\([^)]*\)/g) ?? [];
  return stops.includes(ink);
};

/** The ladder as numbers, for the report and the stdout table. */
const ladderOf = (state) => {
  const surfaces = {
    chrome: state.rail?.background ?? null,
    titlebar: state.titlebarBackground ?? null,
    page: state.mainBackground ?? null,
    dock: state.chat?.background ?? null,
    dockActions: state.dockActions ?? null,
    card: state.cards?.["home-card"] ?? null,
    viewCard: state.cards?.["view-card"] ?? null,
  };
  return {
    dataTheme: state.theme?.dataTheme ?? null,
    skin: state.theme?.skin ?? null,
    tokens: state.theme ?? null,
    surfaces,
    luminance: Object.fromEntries(
      Object.entries(surfaces).map(([key, color]) => [key, luminance(color)]),
    ),
  };
};

/**
 * The app's own scrollbar, measured on the two scrollers the operator names: the
 * sheet's content (`.shell__content`) and the chat transcript
 * (`.chat-panel__body`).
 *
 * What makes this falsifiable is the GUTTER. Chromium lays out a styled
 * scrollbar at exactly the width the CSS asks for, and leaves a platform bar at
 * the platform's own width — 15 to 17 px on Windows. So `offsetWidth -
 * clientWidth` is 8 on a scroller that got the app's treatment and something
 * else on one that did not, and no amount of eyeballing is needed to tell them
 * apart.
 *
 * The pseudo-element reads are Chromium's; where an engine does not answer for
 * them the field is null and the gutter above still carries the claim. That is
 * recorded rather than assumed: `pseudoReadable` in the report says which kind of
 * run this was, so a silently-absent assertion cannot pass for a held one.
 */
const SCROLL_CHROME = `(() => {
  const read = (selector) => {
    const el = document.querySelector(selector);
    if (!el) return null;
    const thumb = getComputedStyle(el, "::-webkit-scrollbar-thumb");
    const track = getComputedStyle(el, "::-webkit-scrollbar-track");
    const bar = getComputedStyle(el, "::-webkit-scrollbar");
    const r = el.getBoundingClientRect();
    return {
      selector,
      box: {
        left: Math.round(r.left),
        top: Math.round(r.top),
        right: Math.round(r.right),
        bottom: Math.round(r.bottom),
        width: Math.round(r.width),
        height: Math.round(r.height)
      },
      // 0 when nothing overflows: the claim below refuses that run first.
      gutterX: el.offsetWidth - el.clientWidth,
      gutterY: el.offsetHeight - el.clientHeight,
      overflowsY: el.scrollHeight > el.clientHeight,
      // Whether the browser itself considers this scroller hovered. This is what
      // separates "the rig cannot make a hidden window hover" — which is a limit
      // of the rig and is recorded as one — from "the hover rule does not fire",
      // which would be a bug in the stylesheet.
      hovered: el.matches(":hover"),
      barWidth: bar ? bar.width : null,
      thumbBackground: thumb ? thumb.backgroundColor : null,
      thumbRadius: thumb ? thumb.borderTopLeftRadius : null,
      trackBackground: track ? track.backgroundColor : null
    };
  };
  const root = getComputedStyle(document.documentElement);
  return {
    sheet: read(".shell__content"),
    transcript: read(".chat-panel__body"),
    thumbToken: root.getPropertyValue("--scrollbar-thumb").trim(),
    mutedForeground: root.getPropertyValue("--muted-foreground").trim(),
    accent: root.getPropertyValue("--accent").trim(),
    primary: root.getPropertyValue("--primary").trim()
  };
})()`;

/**
 * A colour's alpha, or NaN when the value is not a colour at all.
 *
 * Chromium answers a plain `rgba()` for a transparent thumb but a
 * `color(srgb r g b / a)` for one painted by `color-mix()`, so both forms are
 * read here rather than only the first.
 */
const alphaOf = (color) => {
  const value = (color ?? "").trim();
  const rgb = /^rgba?\(([^)]+)\)$/.exec(value);
  if (rgb) {
    const parts = rgb[1].split(/[,/ ]+/).filter(Boolean).map(parseFloat);
    return parts.length > 3 ? parts[3] : 1;
  }
  const srgb = /^color\(srgb\s+([^)]+)\)$/.exec(value);
  if (srgb) {
    const parts = srgb[1].split(/[/ ]+/).filter(Boolean).map(parseFloat);
    return parts.length > 3 ? parts[3] : 1;
  }
  return Number.NaN;
};

/**
 * The scrollbar claims for one palette. `label` names the mode the caller put the
 * window in, so a failure says which run it came from.
 *
 * Every scroller in the window is styled, but only two of them are *asserted*: a
 * claim needs a region that really scrolls, and these are the two the operator
 * named. The rail, the settings overlays and the dialogs take the same rule by
 * cascade, so a regression in the rule shows up here.
 */
function checkScrollChrome(label, scroll) {
  const both = [scroll.sheet, scroll.transcript];
  check(
    `${label}: both named scrollers exist and really overflow`,
    both.every((region) => region && region.overflowsY),
    `sheet ${JSON.stringify(scroll.sheet?.overflowsY)} / transcript ${JSON.stringify(scroll.transcript?.overflowsY)}`,
  );

  for (const [name, region] of [
    ["the sheet's content", scroll.sheet],
    ["the chat transcript", scroll.transcript],
  ]) {
    if (!region) {
      check(`${label}: ${name} was found`, false, "the region is not in the tree");
      continue;
    }
    // The load-bearing one: the platform bar is 15-17px on Windows and the app's
    // is 0.5rem. A gutter of 8 is proof the app's rules won, not a proxy for it.
    check(
      `${label}: ${name} wears the app's 8px bar, not the platform's`,
      region.gutterX === 8,
      `gutter ${region.gutterX}px (bar width ${JSON.stringify(region.barWidth)})`,
    );
    if (region.thumbBackground !== null) {
      // Drawn at rest, and quiet: present enough to read as a bar, faint enough
      // not to compete with the content. A fully transparent thumb is the failure
      // this pins shut — it is invisible, and an operator reads that as "there is
      // no scrollbar here".
      check(
        `${label}: ${name} draws its thumb at rest, quietly`,
        alphaOf(region.thumbBackground) > 0 && alphaOf(region.thumbBackground) <= 0.2,
        `thumb background ${JSON.stringify(region.thumbBackground)}`,
      );
      check(
        `${label}: ${name} draws no track`,
        alphaOf(region.trackBackground) === 0,
        `track background ${JSON.stringify(region.trackBackground)}`,
      );
    }
  }

  // The ink is a neutral taken from the palette's mid ink — the same one muted
  // text wears — and never the accent. A brand-tinted scrollbar is chrome wearing
  // the brand's colour, which is what this pins shut.
  check(
    `${label}: the thumb ink is the palette's mid ink, not the accent`,
    scroll.thumbToken !== "" &&
      scroll.thumbToken === scroll.mutedForeground &&
      scroll.thumbToken !== scroll.accent &&
      scroll.thumbToken !== scroll.primary,
    `--scrollbar-thumb ${JSON.stringify(scroll.thumbToken)} vs --muted-foreground ${JSON.stringify(scroll.mutedForeground)}, --accent ${JSON.stringify(scroll.accent)}`,
  );
}

async function main() {
  fs.mkdirSync(artifactsDir, { recursive: true });

  // The rig opens a real window on the operator's desktop: paint it in the
  // theme the app itself defaults to (tokens.css, [data-theme="dark"]) so a
  // test run is not a white sheet flashing across the screen.
  nativeTheme.themeSource = "dark";

  const win = new BrowserWindow({
    ...DEFAULT_SIZE,
    show: false,
    backgroundColor: "#1a1917",
    // A hidden rig shares the machine with every other rig in the suite, and
    // Chromium throttles a backgrounded window's timers: a real 220 ms hold
    // becomes a coin toss without this. Painting is the switch above.
    webPreferences: { contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });

  const run = (expression) => win.webContents.executeJavaScript(expression, true);

  // Vite re-optimises dependencies the first time a new import appears and
  // reloads the page when it does, which clears the harness globals mid-wait —
  // so poll instead of assuming the first evaluate lands after the module ran.
  // Returns the vault name the harness handed the shell.
  const waitForHarness = async (timeoutMs = 30_000) => {
    const deadline = Date.now() + timeoutMs;
    let lastError = "harness globals never appeared";
    while (Date.now() < deadline) {
      try {
        const ready = await run(`(async () => {
          if (typeof window.shellHarnessReady !== "object") return null;
          await window.shellHarnessReady;
          return typeof window.shellHarnessVaultName === "string"
            ? window.shellHarnessVaultName
            : null;
        })()`);
        if (typeof ready === "string") return ready;
        lastError = "harness globals not present yet";
      } catch (error) {
        lastError = String(error);
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    throw new Error(`harness never became ready: ${lastError}`);
  };

  const sample = async (attempt = 0) => {
    let value;
    try {
      value = await run(SAMPLE);
    } catch (error) {
      if (attempt >= 2) throw error;
      await new Promise((resolve) => setTimeout(resolve, 250));
      return sample(attempt + 1);
    }
    if (!value) throw new Error("harness returned no sample");
    return value;
  };

  const settled = async (ms = 220) => {
    await new Promise((resolve) => setTimeout(resolve, ms));
    return sample();
  };

  const clickToggle = async (selector) =>
    run(`(async () => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return false;
      el.click();
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))));
      return true;
    })()`);

  /** Click one tab of the rail's wing switcher, through React's own handler. */
  const clickWing = async (label) =>
    run(`(async () => {
      const nodes = Array.from(document.querySelectorAll(".nav-rail__wings .ui-segmented__option"));
      const el = nodes.find((n) => ((n.textContent || "").trim()) === ${JSON.stringify(label)});
      if (!el) return false;
      el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, view: window }));
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))));
      return true;
    })()`);

  /**
   * The harness's own theme switch: `applyThemePreference` + `applySkin`, the two
   * calls the provider makes when the preference or the skin changes. It returns
   * the skin it resolved, so a sweep can prove the palette landed rather than
   * measure the previous one.
   */
  const applyTheme = async (skinName, mode) => {
    const applied = await run(
      `window.shellHarnessApplyTheme?.(${JSON.stringify(skinName)}, ${JSON.stringify(mode)}) ?? null`,
    );
    check(
      `the harness switched to ${skinName} ${mode}`,
      applied === skinName,
      `harness resolved ${JSON.stringify(applied)}`,
    );
    return applied;
  };

  /**
   * Every night palette in the app. Named here rather than discovered so a run
   * measures a fixed set; the suite cross-checks this list against the skin
   * registry, so a new dark skin cannot land without being measured.
   */
  const NIGHT_SKINS = ["forge", "nous", "graphite"];

  let report;
  const reportFile = path.join(artifactsDir, "shell-sidebar.json");
  const writeReport = () => {
    fs.mkdirSync(artifactsDir, { recursive: true });
    fs.writeFileSync(reportFile, `${JSON.stringify(report, null, 2)}\n`);
  };
  const timeout = setTimeout(() => {
    // A hang must leave evidence, not just a dead driver: write what was measured
    // so far and name the step, the way every other failure names its geometry.
    report = {
      url,
      ranAt: new Date().toISOString(),
      step,
      failures: [...failures, `the run timed out after 150s at step ${step}`],
      pass: false,
      partial: true,
      screenshots: [],
    };
    writeReport();
    console.error(`shell-sidebar: timed out after 150s at step ${step}`);
    app.exit(1);
  }, 150_000);

  try {
    await win.loadURL(url);
    const vaultName = await waitForHarness();

    // Fixed content size so every number is comparable run to run.
    win.setContentSize(DEFAULT_SIZE.width, DEFAULT_SIZE.height);
    await new Promise((resolve) => setTimeout(resolve, 250));
    win.showInactive();

    // The rig pins the palette it measures. A rig shares this window's storage
    // with the operator's own dev profile, so whatever skin and mode they last
    // chose would otherwise decide what "expanded" is painted in — and a forge
    // claim measured on another palette is worse than no claim at all.
    await applyTheme("forge", "dark");

    const expanded = await settled();
    const { track, collapsedTrack, titlebarHeight, topbarHeight } =
      expanded.tokens;
    const { height: viewportHeight, width: viewportWidth } = expanded.viewport;
    // The live domains the harness handed the shell; the lens must name them.
    const domainNames = await run("window.shellHarnessDomainNames ?? null");
    check(
      "the harness seeded live domains for the lens to offer",
      Array.isArray(domainNames) && domainNames.length >= 3,
      `harness domains ${JSON.stringify(domainNames)}`,
    );

    // The native caption strip is painted by the OS, beside the web content and in
    // the same row the CSS titlebar fills. The provider hands it the titlebar token
    // on every repaint; the harness makes the same third call the provider makes
    // after a skin change, so this read covers the night palette the rig pins.
    const overlayCalls = await run(
      "window.shellHarnessOverlayCalls?.() ?? []",
    );
    check(
      "the native caption strip wears the titlebar's fill",
      Array.isArray(overlayCalls) &&
        overlayCalls.length > 0 &&
        rgbOf(overlayCalls[overlayCalls.length - 1]?.color) ===
          expanded.titlebarBackground,
      `overlay ${JSON.stringify(overlayCalls[overlayCalls.length - 1] ?? null)} vs titlebar ${expanded.titlebarBackground}`,
    );

    // 1 — flush: the rail owns the window's top, left and bottom edges.
    check("rail exists", Boolean(expanded.rail), "no .nav-rail in the shell");
    check(
      "rail flush left",
      expanded.rail?.box.left === 0,
      `left inset ${expanded.rail?.box.left}px`,
    );
    check(
      "rail flush top",
      expanded.rail?.box.top === 0,
      `top inset ${expanded.rail?.box.top}px`,
    );
    check(
      "rail flush bottom",
      expanded.rail?.box.bottom === viewportHeight,
      `bottom ${expanded.rail?.box.bottom}px vs window ${viewportHeight}px`,
    );
    check(
      "rail spans the window height",
      expanded.rail?.box.height === viewportHeight,
      `height ${expanded.rail?.box.height}px vs window ${viewportHeight}px`,
    );
    check(
      "the collapsed track token is the icon column",
      expanded.tokens.collapsedTrack === 56,
      `--shell-nav-width-collapsed resolved to ${expanded.tokens.collapsedTrack}px, not the 56px icon column`,
    );
    check(
      "rail keeps the track width",
      expanded.rail?.box.width === track,
      `rail ${expanded.rail?.box.width}px vs --shell-nav-width ${track}px`,
    );
    // The rail is a pane, not a card: square, flush, and carrying exactly one
    // hairline — on its trailing edge, inside its own width, so the sheet starts
    // on the line rather than one pixel past it. Its other three edges paint
    // nothing; a line there would either box the sidebar in or double the seam
    // the sheet already reads.
    check(
      "rail stays square",
      expanded.rail?.borderRadius === "0px",
      `radius ${expanded.rail?.borderRadius}`,
    );
    check(
      "the rail draws one hairline on its trailing edge and no other edge",
      parseFloat(expanded.rail?.borderRightWidth ?? "0") > 0 &&
        parseFloat(expanded.rail?.borderRightWidth ?? "0") <= 1 &&
        expanded.rail?.borderLeftWidth === "0px" &&
        expanded.rail?.borderTopWidth === "0px" &&
        expanded.rail?.borderBottomWidth === "0px",
      `borders t/r/b/l ${expanded.rail?.borderTopWidth}/${expanded.rail?.borderRightWidth}/${expanded.rail?.borderBottomWidth}/${expanded.rail?.borderLeftWidth}`,
    );

    // 2 — the topband: the rail's first row, carrying the lockup and nothing else.
    // It still starts on the window's top edge, so the leading corner of the strip
    // stays a drag handle; its content sits one rail-content inset down from that
    // edge instead of being squeezed into the titlebar's 32px. The mark is itself
    // the row's one control — a second collapse door — and the square control that
    // used to close this row now lives in the rail's foot.
    check(
      "the topband starts on the window edge and runs past the strip",
      expanded.header?.box.top === 0 &&
        expanded.header?.box.bottom > titlebarHeight,
      `band ${JSON.stringify(expanded.header?.box)} vs titlebar height ${titlebarHeight}px`,
    );
    // The header now carries two visible controls: the lockup (a second door to
    // the same collapse the foot's square control works) and the build number,
    // which is the app's one manual update affordance. The caption row that used
    // to hold the number is gone from the DOM, so reading it here — not in the
    // foot — is the claim.
    check(
      "the topband holds the lockup and the build number",
      expanded.header?.controls.length === 2 &&
        expanded.header?.controls.some(
          (control) => control.label === "Collapse sidebar"
        ) &&
        expanded.header?.controls.some((control) =>
          (control.label ?? "").startsWith("Version ")
        ) &&
        expanded.brandToggle?.hasLogo === true &&
        expanded.brandToggle?.label === "Collapse sidebar" &&
        // No `title`: the mark carries no tooltip. The pointer and the accessible
        // name are the control's whole affordance.
        expanded.brandToggle?.title === null &&
        expanded.brandToggle?.ariaExpanded === "true" &&
        expanded.brandToggle?.ariaControls === "nav-rail" &&
        expanded.header?.version?.badge?.tag === "button",
      `controls ${JSON.stringify(expanded.header?.controls)}, lockup button ${JSON.stringify(expanded.brandToggle)}, version ${JSON.stringify(expanded.header?.version)}`,
    );
    check(
      "the lockup's control keeps the mark inside it, carved out of the drag band",
      Boolean(expanded.brandToggle && expanded.railBrand) &&
        expanded.brandToggle.hasLogo === true &&
        expanded.brandToggle.background === "rgba(0, 0, 0, 0)" &&
        expanded.brandToggle.appRegion === "no-drag" &&
        expanded.header?.appRegion === "drag" &&
        expanded.brandToggle.box.left <= expanded.railBrand.left &&
        expanded.brandToggle.box.right >= expanded.railBrand.right,
      `button ${JSON.stringify(expanded.brandToggle?.box)} around lockup ${JSON.stringify(expanded.railBrand)} in band ${JSON.stringify(expanded.header?.appRegion)}`,
    );
    // The request this claims: the lockup is centred on the sidebar, not anchored
    // to its leading edge. The header's box spans the rail, so its centring line is
    // the column's; the mark's painted (ink-tight) box must sit on it. The version
    // line under it is centred on the same line, so both numbers answer to the
    // rail's box rather than to one another.
    const brandBox = expanded.railBrand;
    const brandCentre =
      brandBox && expanded.rail
        ? (brandBox.left + brandBox.right) / 2
        : -1;
    const railCentre = expanded.rail
      ? (expanded.rail.box.left + expanded.rail.box.right) / 2
      : -1;
    const topInset =
      brandBox && expanded.rail ? brandBox.top - expanded.rail.box.top : -1;
    const versionBox = expanded.header?.version?.box ?? null;
    const versionBadge = expanded.header?.version?.badge ?? null;
    const versionCentre = versionBox
      ? (versionBox.left + versionBox.right) / 2
      : -1;
    const versionToBand =
      versionBox && expanded.wingSwitcher
        ? expanded.wingSwitcher.box.top - versionBox.bottom
        : -1;
    check(
      "the lockup is centred on the rail's column",
      brandBox !== null &&
        expanded.rail !== null &&
        Math.abs(brandCentre - railCentre) <= 1 &&
        brandBox.left >= expanded.rail.box.left &&
        brandBox.right <= expanded.rail.box.right,
      `lockup centre ${brandCentre}px vs rail centre ${railCentre}px, lockup ${JSON.stringify(brandBox)} in rail ${JSON.stringify(expanded.rail?.box)}`,
    );
    // The build number's home moved from the foot's caption row to the header's
    // second line: directly under the centred lockup, centred on the column, with
    // the badge as the header's second visible control. Measured as boxes, so the
    // claim is where it paints rather than where the markup nests it.
    check(
      "the build number sits under the lockup, centred on the column",
      Boolean(versionBox && versionBadge && brandBox && expanded.header) &&
        expanded.header?.version?.display === "flex" &&
        (versionBadge?.text ?? "").startsWith("v") &&
        (versionBadge?.label ?? "").startsWith("Version ") &&
        versionBadge?.inHeader === true &&
        versionBadge?.inSlot === true &&
        versionBadge?.display !== "none" &&
        Math.abs(versionCentre - railCentre) <= 1 &&
        versionBox.top >= brandBox.bottom - 1 &&
        versionBox.top - brandBox.bottom <= 8 &&
        versionBox.bottom <= expanded.header.box.bottom &&
        versionBadge.box.left >= versionBox.left - 1 &&
        versionBadge.box.right <= versionBox.right + 1 &&
        versionBadge.box.top >= versionBox.top - 1 &&
        versionBadge.box.bottom <= versionBox.bottom + 1,
      `version slot ${JSON.stringify(versionBox)} centre ${versionCentre}px vs rail centre ${railCentre}px, badge ${JSON.stringify(versionBadge)}, lockup ${JSON.stringify(brandBox)}`,
    );
    // The version line is what makes the header taller than the lockup's own row:
    // the rail's inset still holds the mark off the window's top, the version sits
    // under it, and the band below follows with its own breath. The old
    // equal-top-and-bottom air no longer holds — the second line spends the space
    // — so the claim is the order and the two gaps, not their equality.
    check(
      "the version line is the header's second line, with air above and below it",
      Boolean(versionBox && brandBox && expanded.header) &&
        topInset >= 12 &&
        expanded.header.box.bottom >= versionBox.bottom &&
        versionToBand >= 8,
      `top inset ${topInset}px, version ${JSON.stringify(versionBox)}, band gap ${versionToBand}px, header ${JSON.stringify(expanded.header?.box)}`,
    );
    // 3 — the collapse toggle at the foot: the sidebar's bottom trailing corner,
    // level with the Log and the vault chip, and the last control in the column.
    check(
      "the collapse toggle sits in the rail's foot",
      Boolean(expanded.railToggle && expanded.foot && expanded.rail) &&
        expanded.railToggle.box.top >= expanded.foot.box.top - 1 &&
        expanded.railToggle.box.bottom <= expanded.foot.box.bottom + 1,
      `toggle ${JSON.stringify(expanded.railToggle?.box)} vs foot ${JSON.stringify(expanded.foot?.box)}`,
    );
    check(
      "the collapse toggle closes the sidebar's bottom corner",
      Boolean(expanded.railToggle && expanded.rail) &&
        expanded.rail.box.bottom - expanded.railToggle.box.bottom <= 16 &&
        expanded.railToggle.box.bottom <= expanded.rail.box.bottom &&
        expanded.railToggle.box.right > expanded.rail.box.left + track * 0.7 &&
        expanded.railToggle.box.right <= expanded.rail.box.right,
      `toggle ${JSON.stringify(expanded.railToggle?.box)} in rail ${JSON.stringify(expanded.rail?.box)}`,
    );
    check(
      "the collapse toggle is the last control in the rail",
      expanded.railToggle?.isLastControl === true,
      "a visible control follows the collapse toggle in the rail",
    );
    check(
      "the toggle is the rail's own, wearing the collapse state",
      expanded.railToggle?.ariaExpanded === "true" &&
        expanded.railToggle?.ariaControls === "nav-rail" &&
        (expanded.railToggle?.icon ?? "").includes("lucide-panel-left-close"),
      `aria-expanded ${JSON.stringify(expanded.railToggle?.ariaExpanded)}, controls ${JSON.stringify(expanded.railToggle?.ariaControls)}, icon ${JSON.stringify(expanded.railToggle?.icon)}`,
    );
    check(
      "the toggle stays inside the rail's box",
      Boolean(expanded.railToggle && expanded.rail) &&
        expanded.railToggle.box.left >= expanded.rail.box.left &&
        expanded.railToggle.box.right <= expanded.rail.box.right,
      `toggle ${JSON.stringify(expanded.railToggle?.box)} in rail ${JSON.stringify(expanded.rail?.box)}`,
    );
    // The wide rail is the full column: labels, the five-wing band, the chats
    // section and the divider above it. Hiding any of them is a thin-rail rule
    // leaking into the expanded state.
    check(
      "the wide rail keeps its text labels",
      expanded.railLabels?.count > 0 && expanded.railLabels?.display !== "none",
      `labels ${expanded.railLabels?.count} display ${JSON.stringify(expanded.railLabels?.display)}`,
    );
    // The Dashboard row wears the glyph a built-in card's heading wears, so the
    // rail and the board read as one thing. Compared class-to-class against the
    // shipping BuiltInBadge the harness mounts: the claim is "the same icon",
    // not "an icon whose name happens to be blocks today".
    const dashboardRow = (expanded.railRows ?? []).find(
      (row) => row.title === "Dashboard",
    );
    check(
      "the Dashboard rail row wears the built-in card's own mark",
      Boolean(expanded.builtInBadgeIcon) &&
        dashboardRow?.icon === expanded.builtInBadgeIcon,
      `rail ${JSON.stringify(dashboardRow?.icon)} vs built-in badge ${JSON.stringify(expanded.builtInBadgeIcon)}`,
    );
    check(
      "no rail row still wears the home glyph",
      (expanded.railRows ?? []).every(
        (row) => !(row.icon ?? "").includes("lucide-home"),
      ),
      `rail icons ${JSON.stringify((expanded.railRows ?? []).map((row) => row.icon))}`,
    );
    check(
      "the wide rail keeps the wing switcher's band",
      expanded.wingsBand !== null && expanded.wingsBand?.display !== "none",
      `band display ${JSON.stringify(expanded.wingsBand?.display)}`,
    );
    check(
      "the wide rail keeps the chats section and the divider above it",
      expanded.chats !== null &&
        expanded.chats?.display !== "none" &&
        expanded.chatsDivider !== null &&
        expanded.chatsDivider?.display !== "none",
      `chats display ${JSON.stringify(expanded.chats?.display)}, divider ${JSON.stringify(expanded.chatsDivider?.display)}`,
    );
    check(
      "nav rows start under the topband",
      (expanded.firstLink?.top ?? 0) >= (expanded.header?.box.bottom ?? 0),
      `first row top ${expanded.firstLink?.top}px vs band bottom ${expanded.header?.box.bottom}px`,
    );

    // 2b — the sidebar's first level: the five-wing switcher in its own band,
    // above the wing's pages and under the header's own breathing room. The band
    // paints no line of its own: the rail's band never had a rule of its own.
    const wingBand = expanded.wingsBand;
    const switcher = expanded.wingSwitcher;
    check(
      "the wing switcher lives in the rail",
      Boolean(switcher?.inRail),
      `switcher ${JSON.stringify(switcher?.box)} in rail ${JSON.stringify(expanded.rail?.box)}`,
    );
    check(
      "the wide wing switcher is horizontal",
      expanded.wingSwitcher?.flexDirection === "row",
      `wings flex-direction ${JSON.stringify(expanded.wingSwitcher?.flexDirection)}`,
    );
    check(
      "the wing switcher is the five wings, in order",
      Boolean(switcher) &&
        switcher.role === "radiogroup" &&
        switcher.optionCount === 5 &&
        JSON.stringify(switcher.labels) ===
          JSON.stringify(["Home", "Define", "Plan", "Act", "Review"]) &&
        switcher.active === "Home",
      `role ${switcher?.role}, options ${JSON.stringify(switcher?.labels)}, active ${JSON.stringify(switcher?.active)}`,
    );
    check(
      "the wing switcher sits above the wing's rows",
      Boolean(wingBand && switcher && expanded.firstLink) &&
        wingBand.box.top >= (expanded.header?.box.bottom ?? 0) &&
        switcher.box.top >= wingBand.box.top &&
        switcher.box.bottom <= wingBand.box.bottom &&
        wingBand.box.bottom <= expanded.firstLink.top + 1,
      `band ${JSON.stringify(wingBand)}, control ${JSON.stringify(switcher?.box)}, first row ${JSON.stringify(expanded.firstLink)}`,
    );
    // The switcher is a rectangular block, not the shared pill: every corner is
    // square, and the rail's own padding is its only margin — one thin gap either
    // side, equal, which is what centres the block in the column.
    check(
      "the wide wing switcher is a square block, not a pill",
      switcher?.borderRadius === "0px" &&
        (switcher?.options ?? []).every(
          (option) => option.borderRadius === "0px",
        ),
      `frame ${JSON.stringify(switcher?.borderRadius)}, tabs ${JSON.stringify(switcher?.options?.map((option) => option.borderRadius))}`,
    );
    check(
      "the wide wing switcher sits centred with one thin margin each side",
      Boolean(switcher && wingBand && expanded.rail) &&
        Math.abs(
          switcher.box.left -
            expanded.rail.box.left -
            (expanded.rail.box.right - switcher.box.right),
        ) <= 1 &&
        switcher.box.left - expanded.rail.box.left >= 3 &&
        expanded.rail.box.right - switcher.box.right >= 3 &&
        switcher.box.left === wingBand.box.left &&
        switcher.box.right === wingBand.box.right,
      `rail ${JSON.stringify(expanded.rail?.box)}, band ${JSON.stringify(wingBand?.box)}, switcher ${JSON.stringify(switcher?.box)}`,
    );
    check(
      "the wide wing switcher's words are clear of its rules",
      Boolean(switcher) &&
        (switcher?.options ?? []).every(
          (option) =>
            option.padding.top >= 5 &&
            option.padding.bottom >= 5 &&
            option.padding.left >= 3 &&
            option.padding.right >= 3 &&
            option.scrollWidth <= option.clientWidth,
        ),
      `padding ${JSON.stringify(switcher?.options?.map((option) => option.padding))}, widths ${JSON.stringify(switcher?.options?.map((option) => [option.scrollWidth, option.clientWidth]))}`,
    );
    // The sheet gave its band back: the page now starts at the strip's bottom
    // edge, 44px higher than it did when `.top-bar` sat in the sheet. The rail's
    // wing band keeps its own 44px, but it is the RAIL's band now: the header's
    // equal inset above the lockup pushed the band down, so it follows the header
    // inside the rail's column and no longer sits level with the dock's tab strip
    // across the pane seam. The dock's band keeps the strip's 44px on its own.
    check(
      "the rail's band keeps its 44px under the header, not beside the dock strip",
      Boolean(wingBand && expanded.chatStrip && expanded.header) &&
        wingBand.box.top >= expanded.header.box.bottom &&
        wingBand.box.height === expanded.tokens.topbarHeight &&
        wingBand.box.bottom === wingBand.box.top + expanded.tokens.topbarHeight &&
        expanded.chatStrip.box.top === titlebarHeight &&
        expanded.chatStrip.box.bottom ===
          titlebarHeight + expanded.tokens.topbarHeight,
      `rail band ${JSON.stringify(wingBand?.box)} under header ${JSON.stringify(expanded.header?.box)}, dock strip ${JSON.stringify(expanded.chatStrip?.box)}, strip ${titlebarHeight}px + band ${expanded.tokens.topbarHeight}px`,
    );
    // The name row is the chip under the strip now: it starts where the strip
    // ends (the seam is unchanged), it is a chip's row rather than the old 44px
    // band, and the chip hangs flush off the strip's bottom edge inside it. The
    // failure this catches: the name row regressed to a full band, or the chip
    // left the strip's bottom edge (a margin/padding reappeared above it).
    const chatRow = expanded.chatHeader;
    const chatChipBox = expanded.chatChip?.box ?? null;
    check(
      "the thread's name row is a chip under the strip, not a second band",
      Boolean(chatRow && chatChipBox && expanded.chatStrip) &&
        chatRow.box.top === expanded.chatStrip.box.bottom &&
        chatRow.box.height < expanded.tokens.topbarHeight &&
        chatRow.box.height >= chatChipBox.height &&
        Math.abs(chatChipBox.top - expanded.chatStrip.box.bottom) <= 1 &&
        chatChipBox.left >= chatRow.box.left - 1 &&
        chatChipBox.right <= chatRow.box.right + 1,
      `name row ${JSON.stringify(chatRow?.box)}, chip ${JSON.stringify(chatChipBox)}, strip bottom ${expanded.chatStrip?.box.bottom}px, old band height ${expanded.tokens.topbarHeight}px`,
    );
    check(
      "the name row paints no hairline of its own",
      chatRow?.borderBottomWidth === "0px",
      `name row underline ${chatRow?.borderBottomWidth} — the strip's bottom rule is the only line between the tabs and the transcript`,
    );
    check(
      "the name row spans the dock and the chip sits inside it",
      Boolean(chatRow && chatChipBox && expanded.chat) &&
        Math.abs(chatRow.box.width - expanded.chat.box.width) <= 1 &&
        chatChipBox.left >= chatRow.box.left - 1 &&
        chatChipBox.right <= chatRow.box.right + 1 &&
        chatChipBox.top >= chatRow.box.top - 1 &&
        chatChipBox.bottom <= chatRow.box.bottom + 1,
      `row ${JSON.stringify(chatRow?.box)}, dock ${JSON.stringify(expanded.chat?.box)}, chip ${JSON.stringify(chatChipBox)}`,
    );
    check(
      "the rail's band paints no line of its own",
      wingBand?.borderBottomWidth === "0px",
      `rail band border ${wingBand?.borderBottomWidth}`,
    );

    // 3 — paint order: the rail's topband, not the titlebar, owns the corner.
    check(
      "rail paints over the titlebar",
      expanded.corner?.insideRail === true,
      `corner element ${JSON.stringify(expanded.corner)}`,
    );

    // 4 — the titlebar no longer names the vault. Round 2 moved the chip into the
    // rail's foot: the strip's leading half is an empty drag handle and it no
    // longer reserves the rail's column with `--nav-column` classes. The chip
    // keeps every part of its old contract (a button, the vault's name, a quiet
    // fill, a dialog) but it now lives with the navigation it belongs to.
    check(
      "the titlebar renders no vault chip",
      expanded.titlebarVault === null,
      `a .window-titlebar__vault is still in the strip: ${JSON.stringify(expanded.titlebarVault)}`,
    );
    check(
      "the titlebar's leading strip is empty",
      expanded.leadingText === "",
      `the strip still carries text: ${JSON.stringify(expanded.leadingText)}`,
    );
    check(
      "the app mark and wordmark are gone",
      expanded.legacyBrand === false,
      "a brand/logo/label element is still in the titlebar",
    );
    // The reported bug: a second toggle rendered in the titlebar when the rail
    // collapsed, on top of the vault chip. There is no titlebar toggle in either
    // state any more — the rail keeps its own in its foot at both widths.
    check(
      "no titlebar toggle exists while the rail is open",
      expanded.titlebarToggle === null,
      `titlebar toggle present: ${JSON.stringify(expanded.titlebarToggle)}`,
    );
    // The chip's new home: the rail's foot. Wide, the foot is one row — the Log
    // and the chip split the room the collapse toggle leaves — and the chip shows
    // the vault's full name. A chip that stayed behind in the strip, or a chip that
    // did not take a pane of the row, is the feature missing rather than moved.
    check(
      "the rail foot renders the vault chip",
      Boolean(expanded.vaultChip),
      "no .nav-rail__vault in the rail",
    );
    check(
      "the chip lives in the rail, in its foot group",
      expanded.vaultChip?.inRail === true && expanded.vaultChip?.inFoot === true,
      `in rail ${expanded.vaultChip?.inRail}, in foot ${expanded.vaultChip?.inFoot}`,
    );
    // The foot is one row now, and no caption row stands under it: the build
    // number moved up under the lockup. The row carries the Log, the chip and the
    // square toggle at its trailing end, so the version is read in the header.
    check(
      "the foot is one row and renders no caption row",
      Boolean(expanded.foot) &&
        expanded.foot.children.length === 1 &&
        expanded.foot.children[0].className.includes("nav-rail__foot-row") &&
        Boolean(expanded.foot.footRow) &&
        expanded.foot.meta === null,
      `foot children ${JSON.stringify(expanded.foot?.children)}, meta ${JSON.stringify(expanded.foot?.meta)}`,
    );
    check(
      "the wide foot row holds the Log, the chip and the toggle on one line",
      Boolean(
        expanded.foot?.footRow &&
          expanded.vaultChip &&
          expanded.foot?.collapse,
      ) &&
        expanded.foot.footRowDirection === "row" &&
        expanded.foot.collapse.inFootRow === true &&
        expanded.foot.collapse.label === "Collapse sidebar" &&
        expanded.foot.collapse.box.left >= expanded.vaultChip.box.right - 1 &&
        expanded.foot.collapse.box.right <= expanded.foot.footRow.right + 1 &&
        // Same line, not under it: one vertical centre for the chip and the
        // square control that closes the row.
        Math.abs(
          (expanded.foot.collapse.box.top +
            expanded.foot.collapse.box.bottom) /
            2 -
            (expanded.vaultChip.box.top + expanded.vaultChip.box.bottom) / 2,
        ) <= 1,
      `toggle ${JSON.stringify(expanded.foot?.collapse?.box)} right of chip ${JSON.stringify(expanded.vaultChip?.box)}, row ${JSON.stringify(expanded.foot?.footRow)}`,
    );
    check(
      "the Log and the vault chip split the navigation row",
      Boolean(expanded.foot?.logRow && expanded.vaultChip && expanded.foot.footRow) &&
        expanded.foot.logRow.width > 0 &&
        Math.abs(expanded.foot.logRow.width - expanded.vaultChip.box.width) <= 1 &&
        expanded.foot.logRow.width >= expanded.foot.footRow.width * 0.4,
      `log ${JSON.stringify(expanded.foot?.logRow)} chip ${JSON.stringify(expanded.vaultChip?.box)} navigation row ${JSON.stringify(expanded.foot?.footRow)}`,
    );
    check(
      "the Log and the vault chip share the foot's row",
      Boolean(expanded.foot?.logRow && expanded.vaultChip) &&
        Math.abs(
          (expanded.foot.logRow.top + expanded.foot.logRow.bottom) / 2 -
            (expanded.vaultChip.box.top + expanded.vaultChip.box.bottom) / 2,
        ) <= 1 &&
        Math.abs(expanded.foot.logRow.height - expanded.vaultChip.box.height) <= 1,
      `log ${JSON.stringify(expanded.foot?.logRow)} chip ${JSON.stringify(expanded.vaultChip?.box)}`,
    );
    check(
      "the wide chip shows the vault's name and hides the initials",
      expanded.vaultChip?.name?.text === vaultName &&
        expanded.vaultChip?.name?.display !== "none" &&
        expanded.vaultChip?.initials?.display === "none",
      `name ${JSON.stringify(expanded.vaultChip?.name)} initials ${JSON.stringify(expanded.vaultChip?.initials)}`,
    );
    check(
      "the wide chip shows its chevron",
      Boolean(expanded.vaultChip?.chevronDisplay) &&
        expanded.vaultChip?.chevronDisplay !== "none",
      `chevron display ${JSON.stringify(expanded.vaultChip?.chevronDisplay)}`,
    );
    check(
      "the chip is a button that opens the vault switcher",
      expanded.vaultChip?.tag === "button" &&
        expanded.vaultChip?.haspopup === "dialog" &&
        expanded.vaultChip?.ariaExpanded === "false" &&
        expanded.vaultChip?.title === "Switch vault",
      `tag ${expanded.vaultChip?.tag}, popup ${expanded.vaultChip?.haspopup}, expanded ${JSON.stringify(expanded.vaultChip?.ariaExpanded)}, title ${JSON.stringify(expanded.vaultChip?.title)}`,
    );
    check(
      "the chip's accessible name carries the full vault name",
      (expanded.vaultChip?.ariaLabel ?? "").includes(vaultName),
      `aria-label ${JSON.stringify(expanded.vaultChip?.ariaLabel)} vs vault ${JSON.stringify(vaultName)}`,
    );
    check(
      "the chip wears the quiet surface fill, not the accent tint",
      isHighlighted(expanded.vaultChip?.background) &&
        expanded.vaultChip?.background === expanded.theme?.bgSubtle &&
        expanded.vaultChip?.background !== expanded.rail?.background &&
        expanded.vaultChip?.background !== expanded.theme?.accent,
      `chip background ${expanded.vaultChip?.background} vs --bg-subtle ${expanded.theme?.bgSubtle}, rail ${expanded.rail?.background}, --accent ${expanded.theme?.accent}`,
    );
    check(
      "the chip's ink is the palette's mid ink, not the accent",
      expanded.vaultChip?.color === expanded.theme?.muted &&
        expanded.vaultChip?.color !== expanded.theme?.accent,
      `chip ink ${expanded.vaultChip?.color} vs --muted ${expanded.theme?.muted}, --accent ${expanded.theme?.accent}`,
    );
    check(
      "the chip is a rounded chip, not the old square strip tab",
      expanded.vaultChip?.radius !== "0px" &&
        expanded.vaultChip?.radius === expanded.tokens.radiusSm,
      `radius ${expanded.vaultChip?.radius} vs --radius-sm ${expanded.tokens.radiusSm}`,
    );
    check(
      "the chip sits inside the rail's column",
      Boolean(expanded.vaultChip && expanded.rail) &&
        expanded.vaultChip.box.left >= expanded.rail.box.left &&
        expanded.vaultChip.box.right <= expanded.rail.box.right,
      `chip ${JSON.stringify(expanded.vaultChip?.box)} in rail ${JSON.stringify(expanded.rail?.box)}`,
    );
    check(
      "the chip is not the rail's last control — the collapse toggle is",
      expanded.vaultChip?.isLastControl === false &&
        expanded.railToggle?.isLastControl === true,
      `chip last ${expanded.vaultChip?.isLastControl}, toggle last ${expanded.railToggle?.isLastControl}`,
    );

    check(
      "the chats section lives inside the sidebar",
      Boolean(expanded.chats?.inRail) &&
        expanded.chats.box.left >= expanded.rail.box.left &&
        expanded.chats.box.right <= expanded.rail.box.right &&
        expanded.chats.title === "Chats" &&
        expanded.chats.newChat &&
        expanded.chats.scrollRegion === "auto",
      `chats ${JSON.stringify(expanded.chats?.box)} inside rail ${JSON.stringify(expanded.rail?.box)}, title ${JSON.stringify(expanded.chats?.title)}, new ${expanded.chats?.newChat}, list overflow ${expanded.chats?.scrollRegion}`,
    );
    check(
      "the chats section is the middle band: under the wing's rows, above the foot",
      Boolean(expanded.chats && expanded.wingSection && expanded.bottomSection) &&
        expanded.chats.box.top >= expanded.wingSection.bottom - 1 &&
        expanded.chats.box.bottom <= expanded.bottomSection.top + 1,
      `chats ${JSON.stringify(expanded.chats?.box)}, wing ends ${expanded.wingSection?.bottom}, foot starts ${expanded.bottomSection?.top}`,
    );
    check(
      "the sheet abuts the sidebar's trailing edge",
      expanded.main?.left === expanded.rail?.box.right,
      `sheet left ${expanded.main?.left}px vs sidebar right ${expanded.rail?.box.right}px`,
    );

    // 5 — the workspace sheet is flush to the rail and the dock, and meets the
    // strip with no mat between them. The rail's box reaches over the titlebar row
    // and paints the mat there, so the sidebar runs to the window's top; the
    // titlebar's own fill begins only where the rail ends, at the sheet's leading
    // edge. The topband draws no fill of its own — it is the rail's mat showing.
    check(
      "the sidebar runs to the window's top wearing the mat",
      expanded.header?.background === "rgba(0, 0, 0, 0)" &&
        sameColor(expanded.rail?.background, expanded.theme?.canvasBaseBackground) &&
        expanded.header?.box.top === 0 &&
        expanded.header?.box.bottom > titlebarHeight &&
        !sameColor(expanded.titlebarBackground, expanded.rail?.background),
      `rail topband ${expanded.header?.background} vs rail ${expanded.rail?.background} vs --canvas-base ${expanded.theme?.canvasBase}; topband ${JSON.stringify(expanded.header?.box)}`,
    );
    check(
      "the rail is unfrosted",
      expanded.rail?.backdropFilter === "none",
      `backdrop ${expanded.rail?.backdropFilter}`,
    );
    // The strip used to reserve the rail's column so the vault chip could start
    // where the sheet does. Round 2 deleted that reservation with the chip: the
    // titlebar carries no nav-column classes. The rail still paints over the
    // strip's leading column, so the studio's top-left corner stays its mat.
    check(
      "the titlebar reserves no rail column and the rail still paints its corner",
      !String(expanded.titlebarClass ?? "").includes("window-titlebar--nav-column") &&
        !String(expanded.titlebarClass ?? "").includes("window-titlebar--nav-collapsed") &&
        expanded.corner?.insideRail === true,
      `titlebar ${JSON.stringify(expanded.titlebarClass)}, corner ${JSON.stringify(expanded.corner)}`,
    );
    check(
      "the sheet closes the gap to the dock and the window's bottom",
      Boolean(
        expanded.main &&
          expanded.chat &&
          expanded.main.right === expanded.chat.box.left &&
          expanded.main.bottom === viewportHeight,
      ),
      `sheet right ${expanded.main?.right}px vs dock left ${expanded.chat?.box.left}px, sheet bottom ${expanded.main?.bottom}px vs window ${viewportHeight}px`,
    );
    // The panel is the rightmost pane now, and it is flush rather than inset.
    check(
      "the chat panel is flush to the window's right and bottom",
      viewportWidth - (expanded.chat?.box.right ?? 0) === 0 &&
        (expanded.chat?.box.bottom ?? 0) === viewportHeight,
      `right inset ${viewportWidth - (expanded.chat?.box.right ?? 0)}px, panel bottom ${expanded.chat?.box.bottom}px of ${viewportHeight}px`,
    );
    check(
      "the chat panel has square corners",
      expanded.chat?.borderRadius === "0px",
      `radius ${expanded.chat?.borderRadius}`,
    );
    check(
      "the dock paints no line of its own",
      expanded.chat?.borderTopWidth === "0px" &&
        expanded.chat?.borderRightWidth === "0px" &&
        expanded.chat?.borderBottomWidth === "0px" &&
        expanded.chat?.borderLeftWidth === "0px",
      `borders t/r/b/l ${expanded.chat?.borderTopWidth}/${expanded.chat?.borderRightWidth}/${expanded.chat?.borderBottomWidth}/${expanded.chat?.borderLeftWidth}`,
    );
    check(
      "the panel's top edge is level with the sheet's",
      expanded.chat?.box.top === titlebarHeight,
      `panel top ${expanded.chat?.box.top}px vs sheet top ${titlebarHeight}px`,
    );
    check(
      "the chat panel wears the sheet's own surface, unfrosted",
      expanded.chat?.backdropFilter === "none" &&
        sameColor(expanded.chat?.background, expanded.mainBackground),
      `panel ${expanded.chat?.background} backdrop ${expanded.chat?.backdropFilter} vs sheet ${expanded.mainBackground}`,
    );
    check(
      "no shadow survives the flush panel",
      expanded.chat?.boxShadow === "none",
      `shadow ${expanded.chat?.boxShadow}`,
    );
    check(
      "the sheet meets the strip with no pane gap",
      expanded.main?.top === titlebarHeight,
      `sheet top ${expanded.main?.top}px (want ${titlebarHeight}px)`,
    );
    // Square on all four corners: the sheet is a pane, not a card, and no corner
    // of it is notched out of the mat — in either arrangement.
    check(
      "the sheet is square on all four corners",
      expanded.sheet?.borderTopLeftRadius === "0px" &&
        expanded.sheet?.borderTopRightRadius === "0px" &&
        expanded.sheet?.borderBottomRightRadius === "0px" &&
        expanded.sheet?.borderBottomLeftRadius === "0px",
      `corners tl/tr/br/bl ${expanded.sheet?.borderTopLeftRadius}/${expanded.sheet?.borderTopRightRadius}/${expanded.sheet?.borderBottomRightRadius}/${expanded.sheet?.borderBottomLeftRadius}`,
    );
    // Two seams, one line each, and no doubles. The sheet's trailing hairline is
    // the seam with the dock. The rail draws the rail|sheet seam on its own
    // trailing edge, inside its width; the sheet's leading edge paints nothing,
    // so the operator reads one hairline and not a two-pixel band.
    check(
      "the sheet wears one hairline, on its trailing edge",
      parseFloat(expanded.sheet?.borderRightWidth ?? "0") > 0 &&
        parseFloat(expanded.sheet?.borderRightWidth ?? "0") <= 1 &&
        expanded.sheet?.borderTopWidth === "0px" &&
        expanded.sheet?.borderBottomWidth === "0px" &&
        expanded.sheet?.borderLeftWidth === "0px",
      `borders t/r/b/l ${expanded.sheet?.borderTopWidth}/${expanded.sheet?.borderRightWidth}/${expanded.sheet?.borderBottomWidth}/${expanded.sheet?.borderLeftWidth}`,
    );
    check(
      "the rail|sheet seam is one line, drawn by the rail",
      parseFloat(expanded.rail?.borderRightWidth ?? "0") > 0 &&
        parseFloat(expanded.rail?.borderRightWidth ?? "0") <= 1 &&
        expanded.sheet?.borderLeftWidth === "0px",
      `rail right ${expanded.rail?.borderRightWidth}, sheet left ${expanded.sheet?.borderLeftWidth}`,
    );
    check(
      "the sheet's top edge sits directly under the strip",
      expanded.sheet?.box.top === titlebarHeight,
      `sheet top at y=${expanded.sheet?.box.top}px, strip ends at ${titlebarHeight}px`,
    );
    // The line between the tabs and the transcript belongs to the tab strip now.
    // The thread's name row is a chip's row and paints no rule of its own, so a
    // border under it — the retired band's hairline — must not come back.
    check(
      "the strip owns the only line between the tabs and the transcript",
      Boolean(expanded.chatStrip && expanded.chatHeader) &&
        parseFloat(expanded.chatStrip.borderBottomWidth || "0") > 0 &&
        parseFloat(expanded.chatStrip.borderBottomWidth || "0") <= 1 &&
        expanded.chatHeader.borderBottomWidth === "0px",
      `strip underline ${expanded.chatStrip?.borderBottomWidth}, name row underline ${expanded.chatHeader?.borderBottomWidth}`,
    );
    // The chip can no longer be measured against the sheet's leading edge — it
    // lives at the foot of the rail now, not on the titlebar row. What replaces
    // that claim is where the foot sits: the rail's last band, under the chats.
    check(
      "the rail foot closes the rail under the chats section",
      Boolean(expanded.foot && expanded.chats && expanded.rail) &&
        expanded.foot.box.top >= expanded.chats.box.bottom - 1 &&
        expanded.foot.box.bottom <= expanded.rail.box.bottom + 1 &&
        expanded.foot.box.left >= expanded.rail.box.left &&
        expanded.foot.box.right <= expanded.rail.box.right,
      `foot ${JSON.stringify(expanded.foot?.box)}, chats ${JSON.stringify(expanded.chats?.box)}, rail ${JSON.stringify(expanded.rail?.box)}`,
    );

    // The night ladder: the studio is a frame around the darkest page. The page
    // canvas is the floor, the cards step up off it, and the mat — the rail and
    // the window frame — wears the palette's quiet band, under the cards and clear
    // of the floor. The titlebar and the dock's action band are the one surface
    // off that band: their own step, darker than the mat and lighter than the page.
    const night = ladderOf(expanded);
    const { chrome, titlebar, page, card, viewCard } = night.luminance;
    const band = night.luminance.dockActions;
    check(
      "the rig is painted in the night skin",
      night.dataTheme === "dark" && night.skin === "forge",
      `theme ${night.dataTheme}, skin ${night.skin}`,
    );
    check(
      "the card probes are on screen",
      Number.isFinite(card) && Number.isFinite(viewCard),
      `probe fills ${JSON.stringify(expanded.cards)}`,
    );
    check(
      "night: the dock's action band wears the strip's fill",
      Number.isFinite(band) &&
        night.surfaces.dockActions === night.surfaces.titlebar &&
        night.tokens.canvasBase === night.tokens.mutedSurface,
      `bar ${night.surfaces.dockActions} vs strip ${night.surfaces.titlebar}; tokens ${night.tokens.canvasBase} vs ${night.tokens.mutedSurface}`,
    );
    check(
      "night: the chrome band sits under the cards and off the page",
      chrome > page && chrome < card && chrome < viewCard,
      `mat ${chrome.toFixed(4)} between page ${page.toFixed(4)} and card ${card.toFixed(4)}/${viewCard.toFixed(4)}`,
    );
    check(
      "night: the titlebar and the dock's bar take one step below the mat",
      titlebar < chrome && titlebar > page && band < chrome && band > page,
      `strip ${night.surfaces.titlebar} (${titlebar.toFixed(4)}) / bar ${night.surfaces.dockActions} (${band.toFixed(4)}) between mat ${night.surfaces.chrome} (${chrome.toFixed(4)}) and page ${night.surfaces.page} (${page.toFixed(4)})`,
    );
    check(
      "night: the cards step up off the page canvas",
      card > page && viewCard > page,
      `card ${night.surfaces.card} (${card.toFixed(4)}), view card ${night.surfaces.viewCard} (${viewCard.toFixed(4)}) vs page ${page.toFixed(4)}`,
    );
    check(
      "night: the page canvas is the darkest surface in the window",
      [chrome, titlebar, page, night.luminance.dock, band, card, viewCard].every(
        (lum) => Number.isFinite(lum) && lum >= page,
      ),
      `page ${page.toFixed(4)} against ${JSON.stringify(night.luminance)}`,
    );
    check(
      "nothing spills past the window",
      expanded.overflow.scrollWidth <= viewportWidth,
      `scrollWidth ${expanded.overflow.scrollWidth}px vs window ${viewportWidth}px`,
    );
    check(
      "rail does not scroll its own topband away",
      expanded.rail?.scrollTop === 0 &&
        (expanded.rail?.scrollHeight ?? 0) <= (expanded.rail?.clientHeight ?? 0),
      `scrollTop ${expanded.rail?.scrollTop}, content ${expanded.rail?.scrollHeight}px in ${expanded.rail?.clientHeight}px`,
    );

    // The domain tab. The sheet's top band is gone: the page now starts at the
    // strip's bottom edge, and the domain lens is raised into the window's strip
    // as the strip's first child — painted on the page canvas, centred on the
    // strip, filling the 32px strip and reaching the page's top edge. The two
    // 8px fillets at its bottom corners are the page flaring into the strip, so
    // the connection is a curve rather than two hard inside corners.
    at("titlebar lens");
    check(
      "the retired top bar is gone from the sheet",
      expanded.legacyTopBar === false,
      "a .top-bar is still in the tree",
    );
    check(
      "the sheet's first child is the page, not a band",
      Boolean(expanded.mainFirstChild) &&
        expanded.mainFirstChild.className.includes("shell__content"),
      `sheet's first child ${JSON.stringify(expanded.mainFirstChild)}`,
    );
    check(
      "the page starts at the strip's bottom edge",
      Boolean(expanded.shellContent && expanded.titlebar) &&
        expanded.shellContent.top === expanded.titlebar.bottom &&
        expanded.shellContent.top === titlebarHeight,
      `page top ${expanded.shellContent?.top}px vs strip bottom ${expanded.titlebar?.bottom}px; with the retired ${topbarHeight}px band it used to start at ${titlebarHeight + topbarHeight}px`,
    );
    check(
      "the strip signals the wide rail",
      expanded.titlebarNavCollapsed === null,
      `data-nav-collapsed ${JSON.stringify(expanded.titlebarNavCollapsed)}`,
    );
    check(
      "the domain lens is the strip's first child",
      Boolean(expanded.lens && expanded.titlebar) &&
        expanded.lens.inTitlebar === true &&
        expanded.lens.firstChild === true,
      `lens ${JSON.stringify(expanded.lens?.box)}, in strip ${expanded.lens?.inTitlebar}, first child ${expanded.lens?.firstChild}`,
    );
    check(
      "the lens fills the strip from its top to the page's top edge",
      Boolean(expanded.lens && expanded.titlebar) &&
        expanded.lens.box.top === expanded.titlebar.top &&
        expanded.lens.box.height === titlebarHeight &&
        expanded.lens.box.bottom === titlebarHeight,
      `lens ${JSON.stringify(expanded.lens?.box)} vs strip ${JSON.stringify(expanded.titlebar)} (${titlebarHeight}px)`,
    );
    check(
      "the lens reaches the page's top edge",
      Boolean(expanded.lens && expanded.shellContent) &&
        expanded.lens.box.bottom === expanded.shellContent.top,
      `lens bottom ${expanded.lens?.box.bottom}px vs page top ${expanded.shellContent?.top}px`,
    );
    check(
      "the lens is balanced between the rail and the controls",
      Boolean(expanded.lens) &&
        expanded.lens.fromRail !== null &&
        expanded.lens.toTrailing !== null &&
        Math.abs(expanded.lens.fromRail - expanded.lens.toTrailing) <= 1,
      `rail gap ${expanded.lens?.fromRail}px vs trailing gap ${expanded.lens?.toTrailing}px`,
    );
    check(
      "the lens stays clear of both neighbours",
      Boolean(expanded.lens && expanded.rail) &&
        expanded.lens.fromRail !== null &&
        expanded.lens.toTrailing !== null &&
        expanded.lens.fromRail > 0 &&
        expanded.lens.toTrailing > 0,
      `rail gap ${expanded.lens?.fromRail}px, trailing gap ${expanded.lens?.toTrailing}px`,
    );
    // In the switcher state the control's own fill is the pill: the page-ink
    // tab and its flares retire, so the lens box itself paints nothing.
    check(
      "the lens's page-ink frame retires once it holds the switcher",
      expanded.lens?.background === "rgba(0, 0, 0, 0)",
      `lens ${expanded.lens?.background}`,
    );
    check(
      "the lens is no-drag so its tab takes clicks",
      expanded.lens?.appRegion === "no-drag",
      `app-region ${JSON.stringify(expanded.lens?.appRegion)}`,
    );
    // The flares are the quiet tab's silhouette; the switcher-state pill draws
    // none (the control's bottom radius is the only curve left).
    check(
      "the lens's retired flares do not paint in the switcher state",
      expanded.lens?.before?.display === "none" &&
        expanded.lens?.after?.display === "none",
      `flares ${JSON.stringify([expanded.lens?.before?.display, expanded.lens?.after?.display])}`,
    );
    // Once the lens holds the switcher it is that control's pill: the page-ink
    // tab and its flares retire (the lens box is square), the control spans the
    // tab's box with a straight top line flush with the strip, and only its
    // bottom corners are rounded at 8px so it sits on the page edge.
    check(
      "the lens box is square once it holds the switcher",
      Boolean(expanded.lens) &&
        expanded.lens.borderTopLeftRadius === "0px" &&
        expanded.lens.borderTopRightRadius === "0px" &&
        expanded.lens.borderBottomLeftRadius === "0px" &&
        expanded.lens.borderBottomRightRadius === "0px",
      `radii ${JSON.stringify([
        expanded.lens?.borderTopLeftRadius,
        expanded.lens?.borderTopRightRadius,
        expanded.lens?.borderBottomLeftRadius,
        expanded.lens?.borderBottomRightRadius,
      ])}`,
    );
    check(
      "the switcher's own pill keeps only its bottom corners rounded",
      Boolean(expanded.lensTabs) &&
        expanded.lensTabs.borderTopLeftRadius === "0px" &&
        expanded.lensTabs.borderTopRightRadius === "0px" &&
        expanded.lensTabs.borderBottomLeftRadius === "8px" &&
        expanded.lensTabs.borderBottomRightRadius === "8px",
      `tabs radii ${JSON.stringify([
        expanded.lensTabs?.borderTopLeftRadius,
        expanded.lensTabs?.borderTopRightRadius,
        expanded.lensTabs?.borderBottomLeftRadius,
        expanded.lensTabs?.borderBottomRightRadius,
      ])}`,
    );
    const lensSwitcher = expanded.domainLens;
    check(
      "the real domain switcher lives inside the lens",
      Boolean(lensSwitcher?.inLens) && Boolean(lensSwitcher?.box),
      `switcher ${JSON.stringify(lensSwitcher)}`,
    );
    check(
      "the lens's switcher fits inside the strip",
      Boolean(lensSwitcher && expanded.lens) &&
        lensSwitcher.box.top >= expanded.lens.box.top &&
        lensSwitcher.box.bottom <= expanded.lens.box.bottom &&
        lensSwitcher.box.height <= titlebarHeight &&
        lensSwitcher.box.height > 0,
      `switcher ${JSON.stringify(lensSwitcher?.box)} in lens ${JSON.stringify(expanded.lens?.box)}`,
    );
    check(
      "the lens is a real multi-option area tab",
      Boolean(lensSwitcher) &&
        Array.isArray(domainNames) &&
        lensSwitcher.optionCount === domainNames.length + 1 &&
        JSON.stringify(lensSwitcher.labels) ===
          JSON.stringify(centredLensLabels(domainNames)),
      `labels ${JSON.stringify(lensSwitcher?.labels)} for harness domains ${JSON.stringify(domainNames)}`,
    );
    // The lens's own segmented control: no outer frame inside the page-ink tab,
    // with the fill and the active tab's line still carrying it. The frame only
    // doubled the outlines when the wing switcher shared a band with the lens;
    // dropping it must not cost the control its shape.
    const lensTabs = expanded.lensTabs;
    check(
      "the lens's segmented control wears no outer frame",
      Boolean(lensTabs) &&
        lensTabs.borderTopWidth === "0px" &&
        lensTabs.borderRightWidth === "0px" &&
        lensTabs.borderBottomWidth === "0px" &&
        lensTabs.borderLeftWidth === "0px",
      `borders ${JSON.stringify(
        lensTabs && [
          lensTabs.borderTopWidth,
          lensTabs.borderRightWidth,
          lensTabs.borderBottomWidth,
          lensTabs.borderLeftWidth,
        ],
      )}`,
    );
    check(
      "the lens's control still reads as tabs without it",
      Boolean(lensTabs) &&
        lensTabs.optionCount ===
          (Array.isArray(domainNames) ? domainNames.length + 1 : 0) &&
        isHighlighted(lensTabs.background) &&
        lensTabs.activeBorderWidth !== "0px" &&
        isHighlighted(lensTabs.activeBackground),
      `fill ${JSON.stringify(lensTabs?.background)}, active border ${JSON.stringify(lensTabs?.activeBorderWidth)}, active fill ${JSON.stringify(lensTabs?.activeBackground)}, options ${lensTabs?.optionCount}`,
    );

    const expandedShot = await win.webContents.capturePage();
    const expandedFile = path.join(artifactsDir, "shell-sidebar-expanded.png");
    fs.writeFileSync(expandedFile, expandedShot.toPNG());
    const cornerShot = await win.webContents.capturePage({
      x: 0,
      y: 0,
      width: 420,
      height: 260,
    });
    const cornerFile = path.join(artifactsDir, "shell-sidebar-corner.png");
    fs.writeFileSync(cornerFile, cornerShot.toPNG());
    // The seam where the sheet and the dock meet under the strip, zoomed to the
    // line the dock owns — the tab strip's bottom rule, with the name chip hanging
    // under it — in pixels.
    const seamShot = await win.webContents.capturePage({
      x: Math.max(0, (expanded.chat?.box.left ?? 0) - 140),
      y: titlebarHeight,
      width: 280,
      height: 120,
    });
    const seamFile = path.join(artifactsDir, "shell-sidebar-seam.png");
    fs.writeFileSync(seamFile, seamShot.toPNG());
    // The tab itself, 1:1, in the strip: the page-ink lens, the compacted
    // segmented control inside it, and both bottom fillets where the page leans
    // into the strip. This is the pixel reading of the geometry and the fillet
    // claims above.
    const lensLeft = expanded.lens?.box.left ?? 0;
    const lensWidth = expanded.lens?.box.width ?? 0;
    const lensShot = await win.webContents.capturePage({
      x: Math.max(0, lensLeft - 24),
      y: 0,
      width: Math.max(1, Math.min(viewportWidth - Math.max(0, lensLeft - 24), lensWidth + 48)),
      height: Math.min(viewportHeight, titlebarHeight + 24),
    });
    const lensFile = path.join(artifactsDir, "shell-sidebar-lens.png");
    fs.writeFileSync(lensFile, lensShot.toPNG());

    // 5b — the switcher is live where it now sits: Define moves the rail to the
    // Define pages, and Home brings them back. Both are read off the rail itself,
    // so a switcher that renders but does not navigate fails here.
    at("wing switcher: Define");
    const clickedDefine = await clickWing("Define");
    check(
      "rail wing switcher clicked (Define)",
      clickedDefine,
      "no Define tab in the rail switcher",
    );
    const defined = await settled(320);
    check(
      "the rail switcher moves to the Define wing",
      defined.wingSwitcher?.active === "Define" &&
        JSON.stringify(defined.wingRows?.map((row) => row.label)) ===
          JSON.stringify(["Dream", "Vision", "Ideal State"]),
      `active ${JSON.stringify(defined.wingSwitcher?.active)}, rows ${JSON.stringify(defined.wingRows?.map((row) => row.label))}`,
    );
    at("wing switcher: Home");
    const clickedHome = await clickWing("Home");
    check(
      "rail wing switcher clicked (Home)",
      clickedHome,
      "no Home tab in the rail switcher",
    );
    const homeAgain = await settled(320);
    check(
      "the rail switcher comes back to the Home wing",
      homeAgain.wingSwitcher?.active === "Home" &&
        JSON.stringify(homeAgain.wingRows?.map((row) => row.label)) ===
          JSON.stringify([
            "Dashboard",
            "Databases",
            "Pages",
            "Documents",
            "Agents",
            "Library",
          ]),
      `active ${JSON.stringify(homeAgain.wingSwitcher?.active)}, rows ${JSON.stringify(homeAgain.wingRows?.map((row) => row.label))}`,
    );

    // 6 — the toggle collapses the rail IN PLACE: the same pane, one icon column
    // wide. The rail never leaves the layout, so the sheet and the chip start
    // beside it rather than under a titlebar toggle — the reported bug was a
    // second toggle at the window's leading edge sitting on the vault chip.
    const clickedCollapse = await clickToggle(".nav-rail .nav-toggle");
    check("collapse toggle clicked", clickedCollapse, "no rail toggle to click");
    const collapsed = await settled();

    check(
      "collapse narrows the rail instead of removing it",
      collapsed.rail !== null && collapsed.railDisplay !== "none",
      `rail ${collapsed.rail ? `display:${collapsed.railDisplay}` : "left the tree"}`,
    );
    check(
      "the thin rail keeps the icon column's width",
      collapsed.rail?.box.width === collapsedTrack,
      `rail ${collapsed.rail?.box.width}px vs --shell-nav-width-collapsed ${collapsedTrack}px`,
    );
    check(
      "collapse puts the shell in the nav-collapsed arrangement",
      collapsed.shellNavCollapsed === true &&
        collapsed.shell?.gridColumns?.[0] === collapsedTrack,
      `shell class ${JSON.stringify(collapsed.shellClass)}, first track ${JSON.stringify(collapsed.shell?.gridColumns?.[0])}px vs ${collapsedTrack}px`,
    );
    check(
      "the thin rail is still flush and square at the window's edges",
      collapsed.rail?.box.left === 0 &&
        collapsed.rail?.box.top === 0 &&
        collapsed.rail?.box.bottom === viewportHeight &&
        collapsed.rail?.box.height === viewportHeight &&
        collapsed.rail?.borderRadius === "0px",
      `box ${JSON.stringify(collapsed.rail?.box)} vs window ${viewportWidth}x${viewportHeight}, radius ${collapsed.rail?.borderRadius}`,
    );
    check(
      "the thin rail still draws one hairline on its trailing edge and no other edge",
      parseFloat(collapsed.rail?.borderRightWidth ?? "0") > 0 &&
        parseFloat(collapsed.rail?.borderRightWidth ?? "0") <= 1 &&
        collapsed.rail?.borderLeftWidth === "0px" &&
        collapsed.rail?.borderTopWidth === "0px" &&
        collapsed.rail?.borderBottomWidth === "0px",
      `borders t/r/b/l ${collapsed.rail?.borderTopWidth}/${collapsed.rail?.borderRightWidth}/${collapsed.rail?.borderBottomWidth}/${collapsed.rail?.borderLeftWidth}`,
    );
    check(
      "the thin rail is painted on the same mat as the wide one",
      sameColor(collapsed.rail?.background, collapsed.theme?.canvasBaseBackground),
      `rail ${collapsed.rail?.background} vs --canvas-base ${collapsed.theme?.canvasBase}`,
    );
    // The header is the drag band, the column's top air and the way back at this
    // width: the lockup leaves (56px cannot hold a word), so the square collapse
    // control moves up here and centres as the pure Q emblem. The band still
    // starts on the window's top edge and runs past the strip.
    check(
      "the thin rail's topband holds the expand control",
      collapsed.header?.controls.length === 1 &&
        collapsed.railToggle?.label === "Expand sidebar" &&
        collapsed.railToggle?.hasEmblem === true &&
        collapsed.brandToggle?.display === "none" &&
        collapsed.header?.box.top === 0 &&
        collapsed.header?.box.bottom > titlebarHeight,
      `controls ${JSON.stringify(collapsed.header?.controls)}, toggle ${JSON.stringify(collapsed.railToggle?.label)} emblem ${JSON.stringify(collapsed.railToggle?.hasEmblem)}, lockup display ${JSON.stringify(collapsed.brandToggle?.display)}, band ${JSON.stringify(collapsed.header?.box)}`,
    );
    // The wing tabs take the band straight under that top air: narrowing the rail
    // must not unhook the first level of navigation from the header's measure, and
    // keeping the header's height is what holds the tabs where the wide rail's
    // horizontal band sits.
    const collapsedWingGap = collapsed.wingsBand && collapsed.header
      ? collapsed.wingsBand.box.top - collapsed.header.box.bottom
      : -1;
    check(
      "the vertical wing tabs follow the header's inset",
      Boolean(collapsed.wingsBand && collapsed.header) &&
        collapsed.wingsBand.box.top >= collapsed.header.box.bottom - 1 &&
        collapsedWingGap >= 0 &&
        collapsedWingGap <= 8,
      `band ${JSON.stringify(collapsed.wingsBand?.box)} under header ${JSON.stringify(collapsed.header?.box)}, gap ${collapsedWingGap}px`,
    );
    check(
      "that control is the studio's pure emblem, and it expands the rail",
      collapsed.railToggle?.label === "Expand sidebar" &&
        collapsed.railToggle?.ariaExpanded === "false" &&
        collapsed.railToggle?.ariaControls === "nav-rail" &&
        (collapsed.railToggle?.icon ?? "") === "" &&
        collapsed.railToggle?.hasEmblem === true,
      `label ${JSON.stringify(collapsed.railToggle?.label)}, aria-expanded ${JSON.stringify(collapsed.railToggle?.ariaExpanded)}, controls ${JSON.stringify(collapsed.railToggle?.ariaControls)}, icon ${JSON.stringify(collapsed.railToggle?.icon)}, emblem ${JSON.stringify(collapsed.railToggle?.hasEmblem)}`,
    );
    check(
      "the rail toggle centres in the icon column",
      Boolean(collapsed.railToggle && collapsed.rail) &&
        Math.abs(
          (collapsed.railToggle.box.left + collapsed.railToggle.box.right) / 2 -
            (collapsed.rail.box.left + collapsed.rail.box.right) / 2,
        ) <= 1,
      `toggle ${JSON.stringify(collapsed.railToggle?.box)} in rail ${JSON.stringify(collapsed.rail?.box)}`,
    );
    check(
      "no titlebar toggle appears when the rail narrows",
      collapsed.titlebarToggle === null,
      `titlebar toggle present: ${JSON.stringify(collapsed.titlebarToggle)}`,
    );
    // The lens balances in the room between the rail and the trailing cluster,
    // so thinning the rail hands half of the freed icon column to each gap and
    // moves the tab left. It must not stay pinned to a window centre line.
    check(
      "the strip signals the collapsed rail",
      collapsed.titlebarNavCollapsed === "true",
      `data-nav-collapsed ${JSON.stringify(collapsed.titlebarNavCollapsed)}`,
    );
    check(
      "the collapsed lens is balanced between the thin rail and the controls",
      Boolean(collapsed.lens) &&
        collapsed.lens.fromRail !== null &&
        collapsed.lens.toTrailing !== null &&
        Math.abs(collapsed.lens.fromRail - collapsed.lens.toTrailing) <= 1,
      `rail gap ${collapsed.lens?.fromRail}px vs trailing gap ${collapsed.lens?.toTrailing}px`,
    );
    check(
      "the lens follows the rail when it collapses",
      Boolean(expanded.lens && collapsed.lens) &&
        collapsed.lens.box.left < expanded.lens.box.left - 1,
      `lens left ${expanded.lens?.box.left}px wide rail vs ${collapsed.lens?.box.left}px thin rail`,
    );
    check(
      "the collapsed lens stays clear of the thin rail",
      Boolean(collapsed.lens && collapsed.rail) &&
        collapsed.lens.fromRail !== null &&
        collapsed.lens.fromRail > 0 &&
        collapsed.lens.toTrailing !== null &&
        collapsed.lens.toTrailing > 0,
      `rail gap ${collapsed.lens?.fromRail}px, trailing gap ${collapsed.lens?.toTrailing}px`,
    );
    check(
      "the collapsed lens still fills the strip and reaches the page",
      Boolean(collapsed.lens && collapsed.shellContent) &&
        collapsed.lens.box.top === 0 &&
        collapsed.lens.box.bottom === titlebarHeight &&
        collapsed.lens.box.bottom === collapsed.shellContent.top,
      `lens ${JSON.stringify(collapsed.lens?.box)} on ${collapsed.lens?.background}, page top ${collapsed.shellContent?.top}px`,
    );
    // The chip travels with the rail: in the thin rail it stacks under the Log's
    // icon and reduces to the vault's initials. The expand control is not here —
    // the way back moved up into the header. It is still the same button — the
    // full vault name stays in its accessible name, so nothing is lost but paint.
    check(
      "the titlebar renders no vault chip when the rail is thin",
      collapsed.titlebarVault === null && collapsed.leadingText === "",
      `titlebar chip ${JSON.stringify(collapsed.titlebarVault)}, leading text ${JSON.stringify(collapsed.leadingText)}`,
    );
    check(
      "the thin rail's one foot row stacks the Log above the chip",
      Boolean(collapsed.foot?.logRow && collapsed.vaultChip && collapsed.foot.footRow) &&
        collapsed.foot.display === "flex" &&
        collapsed.foot.flexDirection === "column" &&
        collapsed.foot.children.length === 1 &&
        collapsed.foot.footRowDirection === "column" &&
        collapsed.foot.logRow.bottom <= collapsed.vaultChip.box.top + 1,
      `foot direction ${JSON.stringify(collapsed.foot?.flexDirection)} row ${JSON.stringify(collapsed.foot?.footRowDirection)}, children ${collapsed.foot?.children.length}, log ${JSON.stringify(collapsed.foot?.logRow)}, chip ${JSON.stringify(collapsed.vaultChip?.box)}`,
    );
    // The version retires with the words: 56px cannot hold the build number as a
    // target, and the caption row it used to sit in no longer exists. The slot in
    // the header is display:none with it, and the foot has neither a meta row nor
    // the square toggle (the emblem in the topband is the way back).
    check(
      "the thin rail hides the version and leaves no caption row or foot toggle",
      collapsed.foot?.meta === null &&
        collapsed.foot?.collapse === null &&
        collapsed.header?.version?.display === "none" &&
        collapsed.header?.version?.badge?.box.width === 0 &&
        collapsed.header?.version?.badge?.box.height === 0,
      `meta ${JSON.stringify(collapsed.foot?.meta)}, foot toggle ${JSON.stringify(collapsed.foot?.collapse)}, version display ${JSON.stringify(collapsed.header?.version?.display)}, badge ${JSON.stringify(collapsed.header?.version?.badge?.box)}`,
    );
    // The way back belongs at the top of the thin column: the square control sits
    // in the header, above the wing tabs, not buried under the rows at the foot.
    check(
      "the expand control leads the thin rail from the topband",
      Boolean(collapsed.railToggle && collapsed.header && collapsed.wingsBand) &&
        collapsed.railToggle.box.top >= collapsed.header.box.top &&
        collapsed.railToggle.box.bottom <= collapsed.header.box.bottom + 1 &&
        collapsed.wingsBand.box.top >= collapsed.header.box.bottom - 1,
      `toggle ${JSON.stringify(collapsed.railToggle?.box)} in header ${JSON.stringify(collapsed.header?.box)}, band ${JSON.stringify(collapsed.wingsBand?.box)}`,
    );
    check(
      "the thin chip is a small square mark in the icon column",
      Boolean(collapsed.vaultChip && collapsed.rail) &&
        collapsed.vaultChip.box.width > 0 &&
        collapsed.vaultChip.box.height > 0 &&
        Math.abs(collapsed.vaultChip.box.width - collapsed.vaultChip.box.height) <= 1 &&
        collapsed.vaultChip.box.width >= 24 &&
        collapsed.vaultChip.box.width <= 32 &&
        collapsed.vaultChip.box.left >= collapsed.rail.box.left &&
        collapsed.vaultChip.box.right <= collapsed.rail.box.right,
      `chip ${JSON.stringify(collapsed.vaultChip?.box)} in rail ${JSON.stringify(collapsed.rail?.box)}`,
    );
    check(
      "the thin chip keeps its full accessible name and its dialog",
      collapsed.vaultChip?.tag === "button" &&
        collapsed.vaultChip?.haspopup === "dialog" &&
        collapsed.vaultChip?.ariaExpanded === "false" &&
        collapsed.vaultChip?.title === "Switch vault" &&
        (collapsed.vaultChip?.ariaLabel ?? "").includes(vaultName),
      `tag ${collapsed.vaultChip?.tag}, popup ${collapsed.vaultChip?.haspopup}, label ${JSON.stringify(collapsed.vaultChip?.ariaLabel)}, title ${JSON.stringify(collapsed.vaultChip?.title)}`,
    );
    check(
      "the thin chip shows the vault's initials and hides the name",
      collapsed.vaultChip?.initials?.text === "HV" &&
        collapsed.vaultChip?.initials?.display !== "none" &&
        collapsed.vaultChip?.name?.display === "none",
      `initials ${JSON.stringify(collapsed.vaultChip?.initials)} name ${JSON.stringify(collapsed.vaultChip?.name)}`,
    );
    check(
      "the thin chip keeps its quiet fill and rounded corners",
      isHighlighted(collapsed.vaultChip?.background) &&
        collapsed.vaultChip?.background === collapsed.theme?.bgSubtle &&
        collapsed.vaultChip?.background !== collapsed.rail?.background &&
        collapsed.vaultChip?.radius !== "0px",
      `background ${collapsed.vaultChip?.background} vs --bg-subtle ${collapsed.theme?.bgSubtle}, rail ${collapsed.rail?.background}, radius ${collapsed.vaultChip?.radius}`,
    );
    check(
      "the thin rail's expand control is its first control, not its last",
      collapsed.railToggle?.isLastControl === false &&
        collapsed.vaultChip?.isLastControl === true,
      `toggle last ${collapsed.railToggle?.isLastControl}, chip last ${collapsed.vaultChip?.isLastControl}`,
    );
    check(
      "the sheet starts at the thin rail, not the window's edge",
      collapsed.main?.left === collapsedTrack,
      `sheet left ${collapsed.main?.left}px vs collapsed track ${collapsedTrack}px`,
    );
    check(
      "the collapse gives back only the rail's own difference",
      Boolean(expanded.main && collapsed.main) &&
        expanded.main.left - collapsed.main.left === track - collapsedTrack,
      `reclaimed ${(expanded.main?.left ?? 0) - (collapsed.main?.left ?? 0)}px, rail difference ${track - collapsedTrack}px`,
    );
    check(
      "the collapse leaves the sheet flush to the dock",
      Boolean(collapsed.main && collapsed.chat) &&
        collapsed.main.right === collapsed.chat.box.left,
      `sheet right ${collapsed.main?.right}px vs dock left ${collapsed.chat?.box.left}px`,
    );
    check(
      "corner still belongs to the rail once collapsed",
      collapsed.corner?.insideRail === true,
      `corner element ${JSON.stringify(collapsed.corner)}`,
    );
    check(
      "collapse spares the chat column",
      collapsed.chat?.box.left === expanded.chat?.box.left &&
        collapsed.chat?.box.width === expanded.chat?.box.width,
      `chat ${JSON.stringify(collapsed.chat?.box)} vs ${JSON.stringify(expanded.chat?.box)}`,
    );

    // The thin rail keeps its first level of navigation: the five-wing switcher
    // turns vertical in the icon column rather than disappearing. The labelled
    // chats section and the row labels still leave, and the page rows stay.
    check(
      "the thin rail keeps the wing switcher's band",
      collapsed.wingsBand !== null && collapsed.wingsBand.display !== "none",
      `band display ${JSON.stringify(collapsed.wingsBand?.display)}`,
    );
    check(
      "the thin wing switcher is vertical",
      collapsed.wingSwitcher?.flexDirection === "column",
      `wings flex-direction ${JSON.stringify(collapsed.wingSwitcher?.flexDirection)}`,
    );
    check(
      "the thin rail stacks all five wings in one column",
      Boolean(collapsed.wingSwitcher && collapsed.rail) &&
        collapsed.wingSwitcher.optionCount === 5 &&
        JSON.stringify(collapsed.wingSwitcher.labels) ===
          JSON.stringify(["Home", "Define", "Plan", "Act", "Review"]) &&
        collapsed.wingSwitcher.options.length === 5 &&
        collapsed.wingSwitcher.options.every(
          (option) =>
            option.box.width > 0 &&
            option.box.height > 0 &&
            option.box.left >= collapsed.rail.box.left &&
            option.box.right <= collapsed.rail.box.right &&
            Math.abs(
              option.box.left - collapsed.wingSwitcher.options[0].box.left,
            ) <= 1 &&
            Math.abs(
              option.box.right - collapsed.wingSwitcher.options[0].box.right,
            ) <= 1,
        ) &&
        collapsed.wingSwitcher.options.every(
          (option, index, all) => index === 0 || option.box.top >= all[index - 1].box.bottom,
        ),
      `direction ${JSON.stringify(collapsed.wingSwitcher?.flexDirection)}, options ${JSON.stringify(collapsed.wingSwitcher?.options)}`,
    );
    check(
      "the thin wing switcher keeps Home marked as the active wing",
      collapsed.wingSwitcher?.active === "Home" &&
        collapsed.wingSwitcher.options.filter((option) => option.active).length === 1,
      `active ${JSON.stringify(collapsed.wingSwitcher?.active)}, active options ${JSON.stringify(collapsed.wingSwitcher?.options.filter((option) => option.active).map((option) => option.label))}`,
    );
    // Square in the thin layout too, and still centred: the icon column's own
    // padding is the thin, equal margin on either side of the block.
    check(
      "the thin wing switcher is a square block, not a pill",
      collapsed.wingSwitcher?.borderRadius === "0px" &&
        (collapsed.wingSwitcher?.options ?? []).every(
          (option) => option.borderRadius === "0px",
        ),
      `frame ${JSON.stringify(collapsed.wingSwitcher?.borderRadius)}, tabs ${JSON.stringify(collapsed.wingSwitcher?.options?.map((option) => option.borderRadius))}`,
    );
    check(
      "the thin wing switcher is centred with one thin margin each side",
      Boolean(collapsed.wingSwitcher && collapsed.wingsBand && collapsed.rail) &&
        Math.abs(
          collapsed.wingSwitcher.box.left -
            collapsed.rail.box.left -
            (collapsed.rail.box.right - collapsed.wingSwitcher.box.right),
        ) <= 1 &&
        collapsed.wingSwitcher.box.left - collapsed.rail.box.left >= 3 &&
        collapsed.rail.box.right - collapsed.wingSwitcher.box.right >= 3 &&
        collapsed.wingSwitcher.box.left === collapsed.wingsBand.box.left &&
        collapsed.wingSwitcher.box.right === collapsed.wingsBand.box.right,
      `rail ${JSON.stringify(collapsed.rail?.box)}, band ${JSON.stringify(collapsed.wingsBand?.box)}, switcher ${JSON.stringify(collapsed.wingSwitcher?.box)}`,
    );
    // The words are the tight dimension in 56px: every tab keeps enough vertical
    // padding for its rule to sit clear of its label, and no label overflows.
    check(
      "the thin wing switcher's words are clear of its rules",
      Boolean(collapsed.wingSwitcher) &&
        (collapsed.wingSwitcher?.options ?? []).every(
          (option) =>
            option.padding.top >= 5 &&
            option.padding.bottom >= 5 &&
            option.padding.left >= 1 &&
            option.padding.right >= 1 &&
            option.scrollWidth <= option.clientWidth,
        ),
      `padding ${JSON.stringify(collapsed.wingSwitcher?.options?.map((option) => option.padding))}, widths ${JSON.stringify(collapsed.wingSwitcher?.options?.map((option) => [option.scrollWidth, option.clientWidth]))}`,
    );
    check(
      "the thin rail's pages sit under the wing switcher",
      Boolean(collapsed.wingsBand && collapsed.firstLink) &&
        collapsed.wingsBand.box.top >= (collapsed.header?.box.bottom ?? 0) - 1 &&
        collapsed.firstLink.top >= collapsed.wingsBand.box.bottom - 1,
      `band ${JSON.stringify(collapsed.wingsBand?.box)}, first row ${JSON.stringify(collapsed.firstLink)}, header bottom ${collapsed.header?.box.bottom}`,
    );
    check(
      "the thin rail hides the chats section and the divider above it",
      (collapsed.chats === null || collapsed.chats.display === "none") &&
        (collapsed.chatsDivider === null ||
          collapsed.chatsDivider.display === "none"),
      `chats display ${JSON.stringify(collapsed.chats?.display)}, divider ${JSON.stringify(collapsed.chatsDivider?.display)}`,
    );
    check(
      "the thin rail hides the row labels",
      collapsed.railLabels?.count > 0 && collapsed.railLabels?.display === "none",
      `labels ${collapsed.railLabels?.count} display ${JSON.stringify(collapsed.railLabels?.display)}`,
    );
    check(
      "the thin rail keeps every nav row",
      Boolean(collapsed.railRows?.length) &&
        collapsed.railRows.length === expanded.railRows?.length,
      `${collapsed.railRows?.length} rows vs ${expanded.railRows?.length}`,
    );
    check(
      "the kept rows stay icon-only and keep their names",
      (collapsed.railRows ?? []).every(
        (row) =>
          row.icon !== null &&
          row.labelDisplay === "none" &&
          Boolean(row.title) &&
          Boolean(row.ariaLabel),
      ),
      `rows ${JSON.stringify(collapsed.railRows?.map((row) => ({ title: row.title, icon: row.icon, label: row.labelDisplay })))}`,
    );
    check(
      "the kept rows centre their icons in the icon column",
      Boolean(collapsed.rail) &&
        (collapsed.railRows ?? []).every(
          (row) =>
            row.iconBox !== null &&
            Math.abs(
              (row.iconBox.left + row.iconBox.right) / 2 -
                (collapsed.rail.box.left + collapsed.rail.box.right) / 2,
            ) <= 1,
        ),
      `icon centres ${JSON.stringify(collapsed.railRows?.map((row) => (row.iconBox ? (row.iconBox.left + row.iconBox.right) / 2 : null)))} vs rail centre ${((collapsed.rail?.box.left ?? 0) + (collapsed.rail?.box.right ?? 0)) / 2}`,
    );

    const collapsedShot = await win.webContents.capturePage();
    const collapsedFile = path.join(artifactsDir, "shell-sidebar-collapsed.png");
    fs.writeFileSync(collapsedFile, collapsedShot.toPNG());

    // 7 — expand from the rail's own toggle: the rail never lost the control, so
    // the way back is exactly where the way in was, not in the titlebar.
    const clickedExpand = await clickToggle(".nav-rail .nav-toggle");
    check("expand toggle clicked", clickedExpand, "no rail toggle to click");
    const restored = await settled();

    check(
      "reopen restores the rail box",
      JSON.stringify(restored.rail?.box) === JSON.stringify(expanded.rail?.box),
      `restored ${JSON.stringify(restored.rail?.box)} vs ${JSON.stringify(expanded.rail?.box)}`,
    );
    check(
      "reopen restores the sheet offset",
      restored.main?.left === expanded.main?.left,
      `sheet left ${restored.main?.left}px vs ${expanded.main?.left}px`,
    );
    check(
      "reopen restores the chip's box in the rail foot",
      JSON.stringify(restored.vaultChip?.box) ===
        JSON.stringify(expanded.vaultChip?.box),
      `restored chip ${JSON.stringify(restored.vaultChip?.box)} vs ${JSON.stringify(expanded.vaultChip?.box)}`,
    );
    check(
      "reopen restores the shell's wide arrangement",
      restored.shellNavCollapsed === false &&
        restored.shell?.gridColumns?.[0] === track,
      `shell class ${JSON.stringify(restored.shellClass)}, first track ${JSON.stringify(restored.shell?.gridColumns?.[0])}px vs ${track}px`,
    );
    check(
      "reopen re-shows the rail's contents",
      restored.railLabels?.display !== "none" &&
        restored.chats?.display !== "none" &&
        restored.chatsDivider?.display !== "none" &&
        restored.wingsBand?.display !== "none",
      `labels ${JSON.stringify(restored.railLabels?.display)}, chats ${JSON.stringify(restored.chats?.display)}, divider ${JSON.stringify(restored.chatsDivider?.display)}, wing band ${JSON.stringify(restored.wingsBand?.display)}`,
    );
    check(
      "reopen turns the rail's toggle back into the collapse control",
      restored.railToggle?.label === "Collapse sidebar" &&
        restored.railToggle?.ariaExpanded === "true" &&
        (restored.railToggle?.icon ?? "").includes("lucide-panel-left-close"),
      `label ${JSON.stringify(restored.railToggle?.label)}, aria-expanded ${JSON.stringify(restored.railToggle?.ariaExpanded)}, icon ${JSON.stringify(restored.railToggle?.icon)}`,
    );
    check(
      "reopen restores the foot's one row, the version and the chip's full name",
      restored.foot?.flexDirection === "column" &&
        restored.foot?.children.length === 1 &&
        restored.foot?.meta === null &&
        restored.foot?.footRowDirection === "row" &&
        restored.header?.version?.display !== "none" &&
        (restored.header?.version?.badge?.text ?? "").startsWith("v") &&
        restored.vaultChip?.name?.display !== "none" &&
        restored.vaultChip?.initials?.display === "none",
      `foot direction ${JSON.stringify(restored.foot?.flexDirection)} row ${JSON.stringify(restored.foot?.footRowDirection)}, children ${JSON.stringify(restored.foot?.children?.length)}, meta ${JSON.stringify(restored.foot?.meta)}, version ${JSON.stringify(restored.header?.version?.display)}, name ${JSON.stringify(restored.vaultChip?.name)}, initials ${JSON.stringify(restored.vaultChip?.initials)}`,
    );
    check(
      "reopen restores the horizontal wing switcher",
      restored.wingSwitcher?.flexDirection === "row",
      `wings flex-direction ${JSON.stringify(restored.wingSwitcher?.flexDirection)}`,
    );

    // The lockup is a second door to the same collapse: a press on the mark folds
    // the rail exactly as the foot's square control does, and the square control
    // comes back at the top of the thin column to reopen it.
    step = "collapse from the lockup";
    const clickedBrand = await clickToggle(".nav-rail__brand-button");
    check(
      "the lockup clicked as a collapse control",
      clickedBrand,
      "no .nav-rail__brand-button to click",
    );
    const brandCollapse = await settled();
    check(
      "the lockup's press collapses the rail to the icon column",
      brandCollapse.shellNavCollapsed === true &&
        brandCollapse.rail?.box.width === collapsedTrack &&
        brandCollapse.header?.controls.length === 1 &&
        brandCollapse.railToggle?.label === "Expand sidebar" &&
        brandCollapse.brandToggle?.display === "none",
      `shell class ${JSON.stringify(brandCollapse.shellClass)}, rail ${JSON.stringify(brandCollapse.rail?.box)}, band controls ${JSON.stringify(brandCollapse.header?.controls)}, toggle ${JSON.stringify(brandCollapse.railToggle?.label)}, lockup display ${JSON.stringify(brandCollapse.brandToggle?.display)}`,
    );
    step = "reopen from the top of the thin rail after a lockup collapse";
    const clickedFootAgain = await clickToggle(".nav-rail .nav-toggle");
    check(
      "the topband's emblem reopened the lockup-collapsed rail",
      clickedFootAgain,
      "no expand toggle to click",
    );
    const brandRestored = await settled();
    check(
      "reopening brings the lockup's control back beside the build number",
      brandRestored.shellNavCollapsed === false &&
        brandRestored.rail?.box.width === track &&
        brandRestored.header?.controls.length === 2 &&
        brandRestored.header?.version?.display !== "none" &&
        brandRestored.brandToggle?.label === "Collapse sidebar" &&
        brandRestored.brandToggle?.box.width > 0,
      `rail ${JSON.stringify(brandRestored.rail?.box)}, band controls ${JSON.stringify(brandRestored.header?.controls)}, version ${JSON.stringify(brandRestored.header?.version?.display)}, lockup button ${JSON.stringify(brandRestored.brandToggle)}`,
    );

    // 8 — the ladder is a *night* ladder. Day keeps its own order, where the mat
    // and the panels sink below the sheet; the same rig, the same skin and only
    // the mode flipped, so a day that inherited the night inks fails here rather
    // than on the operator's screen.
    await applyTheme("forge", "light");
    const day = await settled();

    const dawn = ladderOf(day);
    check(
      "day renders the same skin in its own mode",
      dawn.dataTheme === "light" && dawn.skin === "forge",
      `theme ${dawn.dataTheme}, skin ${dawn.skin}`,
    );
    check(
      "day: the mat still sinks below the sheet",
      dawn.luminance.chrome < dawn.luminance.page &&
        dawn.luminance.titlebar < dawn.luminance.page,
      `mat ${dawn.surfaces.chrome} (${dawn.luminance.chrome.toFixed(4)}) and titlebar ${dawn.luminance.titlebar.toFixed(4)} vs sheet ${dawn.surfaces.page} (${dawn.luminance.page.toFixed(4)})`,
    );
    check(
      "day: the strip keeps the one-band rule",
      sameColor(day.titlebarBackground, day.rail?.background) &&
        day.header?.background === "rgba(0, 0, 0, 0)",
      `strip ${day.titlebarBackground} vs rail ${day.rail?.background} / topband ${day.header?.background}; day lum ${dawn.luminance.titlebar.toFixed(4)} vs ${dawn.luminance.chrome.toFixed(4)}`,
    );
    check(
      "day: the dock's action band keeps the one-band rule too",
      sameColor(day.dockActions, day.titlebarBackground),
      `bar ${day.dockActions} vs strip ${day.titlebarBackground}; day lum ${dawn.luminance.dockActions.toFixed(4)} vs ${dawn.luminance.titlebar.toFixed(4)}`,
    );
    check(
      "day: the panels still recess below the sheet",
      dawn.luminance.card < dawn.luminance.page,
      `card ${dawn.surfaces.card} (${dawn.luminance.card.toFixed(4)}) vs sheet ${dawn.luminance.page.toFixed(4)}`,
    );

    const dayShot = await win.webContents.capturePage();
    const dayFile = path.join(artifactsDir, "shell-sidebar-day.png");
    fs.writeFileSync(dayFile, dayShot.toPNG());

    // 8a — the scrollbar is chrome, so it takes the same two claims the ladder
    // does: it is the app's own bar in both modes, and its ink comes from the
    // palette that is on. Measured here in daylight, where a wrong ink is a dark
    // smudge on a white sheet rather than a subtlety.
    at("scroll-chrome: at rest");
    // The X server parks the pointer over the middle of the window, which is over
    // the sheet — so `:hover` is genuinely true before this read and the sheet's
    // bar is drawn in its hovered strength. Park the pointer on the rail's header
    // (no scroller there) and let a frame pass, so "at rest" is measured at rest.
    win.webContents.sendInputEvent({ type: "mouseMove", x: 2, y: 2 });
    await new Promise((resolve) => setTimeout(resolve, 120));
    const dayScroll = await run(SCROLL_CHROME);
    checkScrollChrome("day", dayScroll);
    check(
      "day: the resting read is taken with nothing hovered",
      dayScroll.sheet?.hovered === false && dayScroll.transcript?.hovered === false,
      `sheet hovered ${dayScroll.sheet?.hovered}, transcript hovered ${dayScroll.transcript?.hovered}`,
    );

    // This read IS the resting state now; the hovered one is produced below by
    // the only device that can force it on a hidden window.
    const scrollRest = {
      sheet: dayScroll.sheet?.thumbBackground ?? null,
      transcript: dayScroll.transcript?.thumbBackground ?? null,
    };
    let scrollSheetHover = { sheet: null, transcript: null };
    let scrollHover = { sheet: null, transcript: null };

    /** Wait for painted frames, bounded — the settle a style change needs. */
    const paint = () =>
      run(
        `new Promise((resolve) => {
           let frames = 0;
           const tick = () => {
             frames += 1;
             if (frames >= 3) resolve(true);
             else requestAnimationFrame(tick);
           };
           requestAnimationFrame(tick);
         })`,
      );

    // And the bar is hover-only, which is the whole of the Hermes treatment: not
    // drawn at rest, drawn when the pointer is in the region it belongs to, and
    // still not drawn in the *other* region — a custom scrollbar follows its own
    // scroller, not hover anywhere in the app.
    //
    // A hidden window cannot be made to hover. That is measured, not assumed: with
    // the pointer dispatched through the browser's own input pipeline,
    // `el.matches(":hover")` still reads false in this rig, so every painted
    // reading of the hovered bar returned the resting one. The device that can
    // produce the state is the one DevTools uses — `CSS.forcePseudoState` over the
    // debugger — and it is used here for exactly that reason. Where the debugger
    // is unavailable the claims below are not silently skipped: `hoverForced` in
    // the report says so, and the resting, gutter and ink claims still carry.
    const forced = { hoverForced: false, error: null };
    const forcePseudo = async (selector, on) => {
      const dbg = win.webContents.debugger;
      if (!dbg.isAttached()) {
        dbg.attach("1.3");
        await dbg.sendCommand("DOM.enable");
        await dbg.sendCommand("CSS.enable");
      }
      const { root } = await dbg.sendCommand("DOM.getDocument", { depth: 1 });
      const { nodeId } = await dbg.sendCommand("DOM.querySelector", {
        nodeId: root.nodeId,
        selector,
      });
      if (!nodeId) throw new Error(`no node for ${selector}`);
      await dbg.sendCommand("CSS.forcePseudoState", {
        nodeId,
        forcedPseudoClasses: on ? ["hover"] : [],
      });
    };
    // No strip capture here, deliberately.
    //
    // A 1:1 crop of the edge is the obvious visual proof, and it cannot be taken
    // from this rig: `capturePage` of a small rect stops settling once the
    // debugger session below is open — the window never returns a bitmap and the
    // rig dies on its own watchdog. That was measured, twice, and it is also why
    // the crops taken before the state was forced came back byte-identical.
    //
    // So the hover claim rests on the computed thumb — which does change, and which
    // went red before the state was forced — and the visual check is the full-window
    // captures, where the resting bar is now drawn and therefore visible, plus the
    // running app where the pointer is real.

    at("scroll-chrome: forced hover");
    try {
      await forcePseudo(".shell__content", true);
      await paint();
      const overSheet = await run(SCROLL_CHROME);
      await forcePseudo(".shell__content", false);
      await forcePseudo(".chat-panel__body", true);
      await paint();
      const overTranscript = await run(SCROLL_CHROME);
      await forcePseudo(".chat-panel__body", false);

      scrollSheetHover = {
        sheet: overSheet.sheet?.thumbBackground ?? null,
        transcript: overSheet.transcript?.thumbBackground ?? null,
      };
      scrollHover = {
        transcript: overTranscript.transcript?.thumbBackground ?? null,
        sheet: overTranscript.sheet?.thumbBackground ?? null,
      };
      forced.hoverForced = true;
    } catch (error) {
      forced.error = error instanceof Error ? error.message : String(error);
    } finally {
      if (win.webContents.debugger.isAttached()) win.webContents.debugger.detach();
    }

    check(
      "day: at rest both regions draw a quiet thumb",
      alphaOf(scrollRest.sheet) > 0 && alphaOf(scrollRest.transcript) > 0,
      `sheet ${JSON.stringify(scrollRest.sheet)}, transcript ${JSON.stringify(scrollRest.transcript)}`,
    );
    if (forced.hoverForced) {
      check(
        "day: hovering the sheet strengthens its thumb and leaves the transcript at rest",
        alphaOf(scrollSheetHover.sheet) > alphaOf(scrollRest.sheet) &&
          alphaOf(scrollSheetHover.transcript) === alphaOf(scrollRest.transcript),
        `sheet ${JSON.stringify(scrollSheetHover.sheet)} (rest ${JSON.stringify(scrollRest.sheet)}), transcript ${JSON.stringify(scrollSheetHover.transcript)}`,
      );
      check(
        "day: hovering the transcript strengthens its thumb and leaves the sheet at rest",
        alphaOf(scrollHover.transcript) > alphaOf(scrollRest.transcript) &&
          alphaOf(scrollHover.sheet) === alphaOf(scrollRest.sheet),
        `transcript ${JSON.stringify(scrollHover.transcript)} (rest ${JSON.stringify(scrollRest.transcript)}), sheet ${JSON.stringify(scrollHover.sheet)}`,
      );
    } else {
      failures.push(
        `day: the hovered scrollbar was NOT measured — the debugger could not force :hover (${forced.error ?? "unknown"})`,
      );
    }

    // 9 — the night ladder holds for every dark palette, not just the default one.
    // The same claims per palette: the page canvas is the deepest surface in the
    // window, the cards step up off it, the mat is its own ink and not the page,
    // and the titlebar strip and the dock's action row take one step below the mat.
    const skins = {};
    const scrolls = {};
    const skinShots = [];
    for (const skinName of NIGHT_SKINS) {
      await applyTheme(skinName, "dark");
      const ladder = ladderOf(await settled());
      skins[skinName] = ladder;

      // The scrollbar rides the same sweep: it is chrome, so every palette has to
      // give it its own mid ink, and the app's own bar has to survive every one.
      const scroll = await run(SCROLL_CHROME);
      scrolls[skinName] = scroll;
      checkScrollChrome(`night[${skinName}]`, scroll);

      const skinShot = await win.webContents.capturePage();
      const skinFile = path.join(artifactsDir, `shell-sidebar-night-${skinName}.png`);
      fs.writeFileSync(skinFile, skinShot.toPNG());
      // The strip and the sheet's leading corner, 1:1, in this palette: the two
      // surfaces the corner change and the titlebar token are about, side by side
      // where they meet.
      const skinCornerShot = await win.webContents.capturePage({
        x: 0,
        y: 0,
        width: 420,
        height: 260,
      });
      const skinCornerFile = path.join(
        artifactsDir,
        `shell-sidebar-night-${skinName}-corner.png`,
      );
      fs.writeFileSync(skinCornerFile, skinCornerShot.toPNG());
      skinShots.push(skinCornerFile);
      // The dock's bottom bar, 1:1, in this palette: the strip's fill on the
      // action row, the collapse control and the build number at the trailing end.
      const skinDockShot = await win.webContents.capturePage({
        x: Math.max(0, viewportWidth - 440),
        y: Math.max(0, viewportHeight - 120),
        width: Math.min(440, viewportWidth),
        height: 120,
      });
      const skinDockFile = path.join(
        artifactsDir,
        `shell-sidebar-night-${skinName}-dock-bar.png`,
      );
      fs.writeFileSync(skinDockFile, skinDockShot.toPNG());
      skinShots.push(skinDockFile);
      skinShots.push(skinFile);

      const { luminance, surfaces, tokens } = ladder;
      const floors = [
        "chrome",
        "titlebar",
        "dock",
        "dockActions",
        "card",
        "viewCard",
      ];
      const lum = (key) => (luminance[key] ?? Number.NaN).toFixed(4);
      check(
        `night[${skinName}]: the rig is on that skin`,
        ladder.skin === skinName && ladder.dataTheme === "dark",
        `theme ${ladder.dataTheme}, skin ${ladder.skin}`,
      );
      check(
        `night[${skinName}]: every surface was measured`,
        floors.every((key) => Number.isFinite(luminance[key])),
        `fills ${JSON.stringify(surfaces)}`,
      );
      check(
        `night[${skinName}]: the dock's action band wears the strip's fill`,
        sameColor(surfaces.dockActions, surfaces.titlebar) &&
          tokens.canvasBase === tokens.mutedSurface,
        `bar ${surfaces.dockActions} vs strip ${surfaces.titlebar}; tokens ${tokens.canvasBase} vs ${tokens.mutedSurface}`,
      );
      // Every night palette gets the strip's and the bar's own step, whatever its
      // mat is: darker than the rail, still clear of the page they cap.
      check(
        `night[${skinName}]: the titlebar and the dock's bar step below the mat`,
        !sameColor(surfaces.titlebar, surfaces.chrome) &&
          !sameColor(surfaces.dockActions, surfaces.chrome) &&
          luminance.titlebar < luminance.chrome &&
          luminance.titlebar > luminance.page &&
          luminance.dockActions < luminance.chrome &&
          luminance.dockActions > luminance.page,
        `strip ${surfaces.titlebar} (${lum("titlebar")}) / bar ${surfaces.dockActions} (${lum("dockActions")}) between mat ${surfaces.chrome} (${lum("chrome")}) and page ${surfaces.page} (${lum("page")})`,
      );
      // An imported theme can carry its own elevation direction: an inverted
      // ladder puts the cards *below* the page. The inverted branch asserts that
      // direction rather than skipping the claim, so a palette that drifts
      // either way still fails.
      const inverted =
        (await run(
          `window.shellHarnessDarkLadder?.(${JSON.stringify(skinName)}) ?? "standard"`,
        )) === "inverted";
      if (inverted) {
        check(
          `night[${skinName}]: the cards sit below the page canvas (upstream ladder)`,
          luminance.card <= luminance.page && luminance.viewCard <= luminance.page,
          `card ${surfaces.card} (${lum("card")}) / viewCard ${surfaces.viewCard} (${lum("viewCard")}) vs page ${surfaces.page} (${lum("page")}) — this skin declares darkLadder "inverted"`,
        );
        check(
          `night[${skinName}]: the mat is still its own ink, above the page`,
          !sameColor(surfaces.chrome, surfaces.page) && luminance.chrome > luminance.page,
          `mat ${surfaces.chrome} (${lum("chrome")}) vs page ${surfaces.page} (${lum("page")})`,
        );
      } else {
        check(
          `night[${skinName}]: the page canvas is the darkest surface in the window`,
          floors.every((key) => luminance[key] >= luminance.page),
          `page ${lum("page")} against ${JSON.stringify(Object.fromEntries(floors.map((key) => [key, lum(key)])))}`,
        );
        check(
          `night[${skinName}]: the mat is its own ink, not the page`,
          !sameColor(surfaces.chrome, surfaces.page) && luminance.chrome > luminance.page,
          `mat ${surfaces.chrome} (${lum("chrome")}) vs page ${surfaces.page} (${lum("page")})`,
        );
        check(
          `night[${skinName}]: the cards step up off the page canvas`,
          luminance.card > luminance.page && luminance.viewCard > luminance.page,
          `card ${surfaces.card} (${lum("card")}) vs page ${surfaces.page} (${lum("page")})`,
        );
      }
    }

    // 10 — first run: fewer than two unlocked areas is one Life surface. The tab
    // keeps the band's height and centres one inert word; the control is absent.
    // Both 0 and 1 unlocked areas are measured, because the rule is "hidden below
    // two" and a one-area vault must not regress into an empty control.
    const quietStates = {};
    const quietShots = [];
    for (const mode of ["none", "one"]) {
      await win.loadURL(`${url}?areas=${mode}`);
      await waitForHarness();
      win.setContentSize(DEFAULT_SIZE.width, DEFAULT_SIZE.height);
      const quietSample = await settled(320);
      const quietMode = await run("window.shellHarnessAreasMode ?? null");
      check(
        `quiet[${mode}]: the harness opened the expected snapshot`,
        quietMode === mode,
        `mode ${JSON.stringify(quietMode)}`,
      );
      const quiet = quietSample.quietLens;
      check(
        `quiet[${mode}]: the lens is the quiet Life label`,
        Boolean(quiet) && quiet.inLens === true && quiet.text === "LIFE",
        `quiet lens ${JSON.stringify(quiet)}`,
      );
      check(
        `quiet[${mode}]: no segmented control renders`,
        quietSample.lensTabs === null && quietSample.lensHasTabs === false,
        `lensTabs ${JSON.stringify(quietSample.lensTabs)}, lensHasTabs ${JSON.stringify(quietSample.lensHasTabs)}`,
      );
      check(
        `quiet[${mode}]: the word is centred in the lens`,
        Boolean(quiet) && Math.abs(quiet.offsetFromLensCentreX) <= 2,
        `offset ${quiet?.offsetFromLensCentreX}px`,
      );
      check(
        `quiet[${mode}]: the quiet label fits the strip`,
        Boolean(quiet) &&
          quiet.height > 0 &&
          quiet.height <= titlebarHeight &&
          quiet.gapAbove >= 0 &&
          quiet.gapBelow >= 0,
        `height ${quiet?.height} in ${titlebarHeight}px strip, gaps ${quiet?.gapAbove}/${quiet?.gapBelow}`,
      );
      // The tab itself is still the strip's centred tab: both gaps stay positive,
      // so the quiet word did not pull it into the rail or the trailing cluster.
      check(
        `quiet[${mode}]: the lens is still the strip's centred tab`,
        Boolean(quietSample.lens) &&
          (quietSample.lens.fromRail ?? 0) > 0 &&
          (quietSample.lens.toTrailing ?? 0) > 0,
        `lens ${JSON.stringify(
          quietSample.lens && {
            fromRail: quietSample.lens.fromRail,
            toTrailing: quietSample.lens.toTrailing,
          },
        )}`,
      );
      // The quiet lens has no control to be the pill, so it keeps the page-ink
      // tab and its two bottom flares — the silhouette the switcher state retires.
      const quietBefore = quietSample.lens?.before;
      const quietAfter = quietSample.lens?.after;
      check(
        `quiet[${mode}]: the quiet tab keeps its rounded top and both flares`,
        quietSample.lens?.borderTopLeftRadius === "8px" &&
          quietSample.lens?.borderTopRightRadius === "8px" &&
          quietSample.lens?.borderBottomLeftRadius === "0px" &&
          quietSample.lens?.borderBottomRightRadius === "0px" &&
          quietBefore?.display !== "none" &&
          quietAfter?.display !== "none" &&
          quietBefore?.width === "8px" &&
          quietBefore?.height === "8px" &&
          quietAfter?.width === "8px" &&
          quietAfter?.height === "8px" &&
          gradientPaints(quietBefore?.backgroundImage, quietSample.mainBackground) &&
          gradientPaints(quietAfter?.backgroundImage, quietSample.mainBackground),
        `radii ${JSON.stringify([
          quietSample.lens?.borderTopLeftRadius,
          quietSample.lens?.borderTopRightRadius,
          quietSample.lens?.borderBottomLeftRadius,
          quietSample.lens?.borderBottomRightRadius,
        ])} flares ${JSON.stringify([quietBefore, quietAfter])} vs page ink ${quietSample.mainBackground}`,
      );
      const quietFile = path.join(
        artifactsDir,
        `shell-sidebar-quiet-${mode}.png`,
      );
      fs.writeFileSync(quietFile, (await win.webContents.capturePage()).toPNG());
      quietShots.push(quietFile);
      quietStates[mode] = quietSample;
    }

    report = {
      url,
      ranAt: new Date().toISOString(),
      window: { ...DEFAULT_SIZE },
      vaultName,
      // The live domains the harness handed the shell: the lens's option list is
      // asserted against these, so the report names what the tab should offer.
      domains: domainNames,
      tokens: expanded.tokens,
      // The Dashboard's rail mark beside the built-in card badge it must match,
      // so "same icon" is a stated pair in the artifact rather than a claim the
      // reader has to diff out of expanded.railRows themselves.
      dashboardMark: {
        rail: dashboardRow?.icon ?? null,
        builtInBadge: expanded.builtInBadgeIcon,
      },
      expanded,
      collapsed,
      restored,
      brandCollapse,
      brandRestored,
      // The rail switcher's own trip: the Define sample and the Home sample it
      // came back to. The tests read the rail rows off these, so the claim that
      // the control navigates is made on the shipping switcher.
      wingSwitch: { defined, home: homeAgain },
      day,
      ladder: { night, day: dawn, skins },
      // Every overlay hand-off the provider (and the harness's repaint stand-in)
      // made, oldest first: the native caption strip's fill is the titlebar's.
      overlay: overlayCalls,
      scroll: {
        day: dayScroll,
        night: scrolls,
        hover: {
          pointerOut: scrollRest,
          overSheet: scrollSheetHover,
          overTranscript: scrollHover,
          // How the hovered state was produced. A hidden window cannot be made to
          // hover by dispatching a pointer (`matches(":hover")` stays false), so the
          // state is forced through the debugger, the way DevTools' `:hov` panel
          // does. Recorded here because it is the difference between a measured
          // claim and an unmeasurable one.
          forcedByDebugger: forced.hoverForced,
          forceError: forced.error,
        },
        // Whether this engine answers for the scrollbar pseudo-elements at all.
        // Where it does not, the gutter is the claim that carries this section,
        // and the absence is visible here instead of passing for a held one.
        pseudoReadable: dayScroll.sheet?.thumbBackground !== null,
      },
      reclaimedPx: (expanded.main?.left ?? 0) - (collapsed.main?.left ?? 0),
      // The first-run band at 0 and 1 unlocked areas: the quiet Life label, its
      // centring and the absent control. The tests read these rather than the
      // screenshots, so "hidden below two" is a measured claim in the artifact.
      quiet: quietStates,
      screenshots: [
        expandedFile,
        cornerFile,
        seamFile,
        lensFile,
        collapsedFile,
        dayFile,
        ...skinShots,
        ...quietShots,
      ],
      failures,
      pass: failures.length === 0,
    };
  } catch (error) {
    report = {
      url,
      ranAt: new Date().toISOString(),
      failures: [
        ...failures,
        `threw at ${step}: ${error instanceof Error ? error.message : String(error)}`,
      ],
      pass: false,
    };
  } finally {
    clearTimeout(timeout);
  }

  writeReport();

  const rows = [report.expanded, report.collapsed, report.restored].filter(
    (state) => state && state.tokens,
  );
  const labels = ["expanded", "collapsed", "restored"];
  // The rail has one square toggle: at the foot while it is wide, in the topband
  // while it is thin. The column is always that control's box — there is no
  // second, titlebar-placed control to fall back to.
  const railToggleAt = (state) =>
    state.railToggle?.box
      ? `${state.railToggle.box.bottom}/${state.railToggle.box.right}`
      : "—";
  const table = [
    ["state", "rail L/T/B", "rail size", "band ctrls", "toggle B/R", "foot dir", "chip L/W", "sheet L", "lens L/gaps", "page T", "corner"],
  ];
  for (let i = 0; i < rows.length; i += 1) {
    const state = rows[i];
    table.push([
      labels[i],
      state.rail ? `${state.rail.box.left}/${state.rail.box.top}/${state.rail.box.bottom}` : "none",
      state.rail ? `${state.rail.box.width}x${state.rail.box.height}` : "—",
      state.header ? String(state.header.controls.length) : "—",
      railToggleAt(state),
      String(state.foot?.flexDirection ?? "—"),
      state.vaultChip
        ? `${state.vaultChip.box.left}x${state.vaultChip.box.width}`
        : "—",
      String(state.main?.left ?? "—"),
      state.lens
        ? `${state.lens.box.left}/${state.lens.fromRail}<>${state.lens.toTrailing}`
        : "—",
      String(state.shellContent?.top ?? "—"),
      state.corner ? (state.corner.insideRail ? "rail" : "titlebar") : "—",
    ]);
  }
  const widths = table[0].map((_, i) => Math.max(...table.map((row) => row[i].length)));
  const format = (row) => row.map((cell, i) => cell.padEnd(widths[i])).join("  ");
  for (const row of table) console.log(format(row));

  // The ladder, palette by palette: surface ink and its luminance, so the ordering
  // the run asserts is readable without opening the JSON.
  if (report.ladder) {
    const cell = (data, key) =>
      data?.surfaces?.[key]
        ? `${data.surfaces[key]} ${(data.luminance[key] ?? Number.NaN).toFixed(4)}`
        : "—";
    const rows = [
      ["palette", "mat (chrome)", "page canvas", "card", "dock action band"],
    ];
    const row = (label, data) =>
      rows.push([
        label,
        cell(data, "chrome"),
        cell(data, "page"),
        cell(data, "card"),
        cell(data, "dockActions"),
      ]);
    for (const [name, data] of Object.entries(report.ladder.skins ?? {})) {
      row(`night ${name}`, data);
    }
    if (report.ladder.day) row("day forge", report.ladder.day);
    const widths = rows[0].map((_, i) =>
      Math.max(...rows.map((row) => row[i].length)),
    );
    console.log("");
    for (const row of rows) {
      console.log(row.map((value, i) => value.padEnd(widths[i])).join("  "));
    }
  }

  // The scrollbar, palette by palette: the gutter that proves the app's bar
  // replaced the platform's, and the ink it drew with.
  if (report.scroll) {
    const rows = [["palette", "sheet gutter", "sheet thumb ink", "transcript gutter", "transcript thumb ink"]];
    const row = (label, data) =>
      rows.push([
        label,
        data?.sheet ? `${data.sheet.gutterX}px` : "—",
        data?.thumbToken || "—",
        data?.transcript ? `${data.transcript.gutterX}px` : "—",
        data?.thumbToken || "—",
      ]);
    row("day forge", report.scroll.day);
    for (const [name, data] of Object.entries(report.scroll.night ?? {})) {
      row(`night ${name}`, data);
    }
    rows.push([
      "pointer out",
      "—",
      JSON.stringify(report.scroll.hover?.pointerOut?.sheet ?? null),
      "—",
      JSON.stringify(report.scroll.hover?.pointerOut?.transcript ?? null),
    ]);
    rows.push([
      "over sheet",
      "—",
      JSON.stringify(report.scroll.hover?.overSheet?.sheet ?? null),
      "—",
      JSON.stringify(report.scroll.hover?.overSheet?.transcript ?? null),
    ]);
    rows.push([
      "over transcript",
      "—",
      JSON.stringify(report.scroll.hover?.overTranscript?.sheet ?? null),
      "—",
      JSON.stringify(report.scroll.hover?.overTranscript?.transcript ?? null),
    ]);
    const widths = rows[0].map((_, i) =>
      Math.max(...rows.map((r) => r[i].length)),
    );
    console.log("");
    for (const r of rows) {
      console.log(r.map((value, i) => value.padEnd(widths[i])).join("  "));
    }
    console.log(
      `scrollbar pseudo-elements readable: ${report.scroll.pseudoReadable}`,
    );
  }

  console.log("");
  console.log(`report: ${reportFile}`);
  for (const failure of report.failures ?? []) console.log(`FAIL ${failure}`);
  console.log(report.pass ? "shell sidebar: PASS" : "shell sidebar: FAIL");

  app.exit(report.pass ? 0 : 1);
}

app.on("window-all-closed", () => {});

app
  .whenReady()
  .then(main)
  .catch((error) => {
    console.error(`shell-sidebar: ${error instanceof Error ? error.stack : error}`);
    app.exit(1);
  });
