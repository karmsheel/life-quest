/**
 * Drives the titlebar's area lens in a real Electron window and turns the
 * measurements into `e2e/artifacts/domain-lens.{json,png}`.
 *
 * The lens is the window's one area control. Four things about it are easy to
 * regress and hard to see in a unit test: the names (a flex-basis measured from
 * an already-squeezed row pins the ellipsis forever), the row's dividers (the
 * rounded tab corners turn a border-left into a parenthesis), the pill (the
 * control's own fill filling the tab box with square top corners and only the
 * bottom corners rounded, no page-ink frame or flares), and the raised LIFE mark
 * (a circle half again the old size that hangs over the page's top edge, not a
 * fourth tab inside the band).
 *
 * The harness is the real shell (`shell-sidebar.html`) with seven custom area
 * names — the shape the operator reported. `?areas=all` is the same page with
 * the harness's default three, so a pass cannot depend on one vault's width.
 *
 * NOT covered here: the ellipsis on a window genuinely too narrow for all the
 * names. That is the designed fallback; the rig proves the 1280px strip shows
 * every word and that a 1024px one still keeps the control between its floors.
 *
 * Run with the dev server up (`npm run dev`):
 *
 *   node e2e/domain-lens.electron.mjs
 *
 * Exit code 0 = every claim held and the report was written.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, nativeTheme } from "electron";

app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");

const here = path.dirname(fileURLToPath(import.meta.url));
const artifactsDir = path.join(here, "artifacts");
const baseUrl =
  process.env.LIFEQUEST_E2E_URL ??
  "http://127.0.0.1:5173/e2e/shell-sidebar.html";
const WIDTH = 1280;
const HEIGHT = 900;
const NARROW = 1024;

const failures = [];
const check = (name, ok, detail) => {
  if (!ok) failures.push(`${name}: ${detail}`);
};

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
      height: Math.round(r.height),
    };
  };
  const q = (selector, root = document) => root.querySelector(selector);
  const lens = q(".window-titlebar__lens");
  const rail = q(".nav-rail");
  const trailing = q(".window-titlebar__trailing");
  const switcher = q(".domain-switcher");
  const tabs = q(".domain-switcher__tabs");
  const life = q(".domain-switcher__overview");
  const lifeName = life ? q(".domain-switcher__name", life) : null;
  const pseudo = (el, which) => {
    if (!el) return null;
    const style = getComputedStyle(el, which);
    return {
      content: style.content,
      width: style.width,
      backgroundColor: style.backgroundColor,
      left: style.left,
      top: style.top,
      bottom: style.bottom,
    };
  };
  return {
    viewport: { width: window.innerWidth, height: window.innerHeight },
    titlebar: box(q(".window-titlebar")),
    lens: box(lens),
    rail: box(rail),
    trailing: box(trailing),
    switcher: box(switcher),
    tabs: tabs
      ? {
          box: box(tabs),
          borderTopLeftRadius: getComputedStyle(tabs).borderTopLeftRadius,
          borderTopRightRadius: getComputedStyle(tabs).borderTopRightRadius,
          borderBottomLeftRadius: getComputedStyle(tabs).borderBottomLeftRadius,
          borderBottomRightRadius: getComputedStyle(tabs).borderBottomRightRadius,
          background: getComputedStyle(tabs).backgroundColor,
        }
      : null,
    lensFillets: lens
      ? {
          before: (() => {
            const style = getComputedStyle(lens, "::before");
            return { display: style.display, content: style.content };
          })(),
          after: (() => {
            const style = getComputedStyle(lens, "::after");
            return { display: style.display, content: style.content };
          })(),
        }
      : null,
    life: life
      ? {
          box: box(life),
          name: lifeName
            ? {
                box: box(lifeName),
                text: (lifeName.textContent || "").trim(),
                scrollWidth: lifeName.scrollWidth,
                clientWidth: lifeName.clientWidth,
                fontSize: getComputedStyle(lifeName).fontSize,
              }
            : null,
          height: getComputedStyle(life).height,
          width: getComputedStyle(life).width,
          borderRadius: getComputedStyle(life).borderRadius,
          background: getComputedStyle(life).backgroundColor,
          borderColor: getComputedStyle(life).borderTopColor,
          checked: life.getAttribute("aria-checked") === "true",
        }
      : null,
    tabsBackground: tabs ? getComputedStyle(tabs).backgroundColor : null,
    // The strip's own ink: the LIFE mark is filled with it, so the sample has to
    // carry both numbers for the check to compare them.
    titlebarBackground: getComputedStyle(q(".window-titlebar")).backgroundColor,
    activeBorderWidth: (() => {
      const active = q(
        '.domain-switcher__tabs .ui-segmented__option[aria-checked="true"]',
      );
      return active ? getComputedStyle(active).borderTopWidth : null;
    })(),
    options: [
      ...document.querySelectorAll(
        ".domain-switcher__tabs .ui-segmented__option",
      ),
    ].map((option) => {
      const name = q(".domain-switcher__name", option);
      return {
        text: (option.textContent || "").trim(),
        box: box(option),
        inSide: Boolean(option.closest(".domain-switcher__side")),
        isLife: option.classList.contains("domain-switcher__overview"),
        checked: option.getAttribute("aria-checked") === "true",
        name: name
          ? {
              text: (name.textContent || "").trim(),
              box: box(name),
              scrollWidth: name.scrollWidth,
              clientWidth: name.clientWidth,
              fontSize: getComputedStyle(name).fontSize,
            }
          : null,
        divider: pseudo(option, "::before"),
      };
    }),
    overflow: {
      titlebar: getComputedStyle(q(".window-titlebar")).overflow,
      switcher: switcher ? getComputedStyle(switcher).overflow : null,
      tabs: tabs ? getComputedStyle(tabs).overflow : null,
    },
    /*
     * The one point where the raised mark and the pane under the strip can
     * disagree: the mark's bottom overhang sits on the dock's top edge by
     * design when the dock's column holds the strip's centre. The mark must own
     * that point, or its circle reads as cut off by the dock.
     */
    lifeBottomHit: (() => {
      if (!life) return null;
      const b = life.getBoundingClientRect();
      const x = Math.round(b.left + b.width / 2);
      const y = Math.round(b.bottom - 2);
      const hit = document.elementFromPoint(x, y);
      const dock = q(".chat-panel");
      const d = dock ? dock.getBoundingClientRect() : null;
      return {
        x,
        y,
        insideLife: Boolean(hit && life.contains(hit)),
        hitTag: hit ? hit.tagName.toLowerCase() : null,
        hitClass: hit && typeof hit.className === "string" ? hit.className : "",
        dockCoversPoint: Boolean(
          d && x >= d.left && x <= d.right && y >= d.top && y <= d.bottom,
        ),
      };
    })(),
    /*
     * The empty room either side of the tab, measured to the chrome that
     * actually bounds it: the rail's trailing edge on a leading rail, the
     * window's leading edge when the rail is not in the strip, and the trailing
     * cluster on the other side. Equal numbers are the whole point of the
     * five-track strip; a tab parked on the window's centre line reads lopsided
     * because the rail is wider than the controls.
     */
    gaps: (() => {
      const lensBox = box(lens);
      const trailingBox = box(q(".window-titlebar__trailing"));
      if (!lensBox || !trailingBox) return null;
      const bar = q(".window-titlebar");
      const place = bar?.getAttribute("data-nav-place") || "left";
      const leftBoundary =
        place === "left"
          ? (q(".nav-rail")?.getBoundingClientRect().right ?? 0)
          : 0;
      return {
        place,
        left: Math.round(lensBox.left - leftBoundary),
        right: Math.round(trailingBox.left - lensBox.right),
      };
    })(),
  };
})()`;

async function main() {
  fs.mkdirSync(artifactsDir, { recursive: true });
  nativeTheme.themeSource = "dark";

  const win = new BrowserWindow({
    width: WIDTH,
    height: HEIGHT,
    show: false,
    backgroundColor: "#1a1917",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  const run = (expression) => win.webContents.executeJavaScript(expression, true);

  const waitForHarness = async (timeoutMs = 30_000) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try {
        const ready = await run(`(async () => {
          if (typeof window.shellHarnessReady !== "object") return false;
          await window.shellHarnessReady;
          return true;
        })()`);
        if (ready) return;
      } catch {
        // Vite re-optimises and reloads; poll rather than assume the first
        // evaluate lands after the harness module ran.
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    throw new Error("the harness never became ready");
  };

  const sample = async () => {
    await run("document.fonts?.ready ?? Promise.resolve()");
    await new Promise((resolve) => setTimeout(resolve, 250));
    return run(SAMPLE);
  };

  const load = async (query) => {
    await win.loadURL(`${baseUrl}?areas=${query}`);
    await waitForHarness();
    win.setContentSize(WIDTH, HEIGHT);
    await new Promise((resolve) => setTimeout(resolve, 300));
    win.showInactive();
    // The rig pins its palette so the picture and the numbers are the same
    // palette run to run; the harness writer is the product's own.
    await run(`window.shellHarnessApplyTheme?.("forge", "dark") ?? null`);
    await new Promise((resolve) => setTimeout(resolve, 500));
    return sample();
  };

  const report = { url: baseUrl, ranAt: new Date().toISOString(), failures };

  try {
    const many = await load("many");
    report.many = many;
    const domains = await run("window.shellHarnessDomainNames ?? null");
    report.domains = domains;

    check(
      "the harness seeded the seven reported names",
      Array.isArray(domains) && domains.length === 7,
      `domains ${JSON.stringify(domains)}`,
    );
    check(
      "the lens is the titlebar's raised tab",
      many.lens &&
        many.titlebar &&
        many.lens.top === many.titlebar.top &&
        many.lens.bottom <= many.titlebar.bottom,
      `lens ${JSON.stringify(many.lens)} titlebar ${JSON.stringify(many.titlebar)}`,
    );
    check(
      "the lens names every area plus LIFE",
      many.options.length === 8 &&
        many.options.filter((o) => o.isLife).length === 1,
      `options ${JSON.stringify(many.options.map((o) => o.text))}`,
    );
    for (const option of many.options) {
      if (!option.name || option.isLife) continue;
      check(
        `the lens shows "${option.text}" in full`,
        option.name.scrollWidth <= option.name.clientWidth + 1,
        `scrollWidth ${option.name.scrollWidth} on clientWidth ${option.name.clientWidth}`,
      );
    }
    // Five seams between seven areas: one between each neighbouring pair in
    // its side, none beside LIFE and none before a side's first area.
    const dividers = many.options.filter((o) => o.divider?.content === '""');
    check(
      "the lens draws a divider between neighbouring areas",
      dividers.length === 5,
      `${dividers.length} dividers: ${JSON.stringify(dividers.map((o) => o.text))}`,
    );
    for (const option of dividers) {
      check(
        `the divider before "${option.text}" is a hairline`,
        option.divider.width === "1px" &&
          option.divider.backgroundColor !== "rgba(0, 0, 0, 0)",
        `width ${option.divider.width}, ink ${option.divider.backgroundColor}`,
      );
    }
    check(
      "the dividers stay between areas, not beside LIFE",
      many.options
        .filter((o) => !o.inSide)
        .every((o) => o.divider?.content !== '""'),
      `outside-side dividers ${JSON.stringify(
        many.options.filter((o) => !o.inSide).map((o) => o.text),
      )}`,
    );
    check(
      "the LIFE mark is half again the old 26px button",
      many.life &&
        many.life.box.width >= 38 &&
        many.life.box.height >= 38 &&
        many.life.box.height <= 42,
      `life ${JSON.stringify(many.life?.box)}`,
    );
    check(
      "the LIFE mark is still a circle",
      many.life && many.life.borderRadius === "999px",
      `border-radius ${many.life?.borderRadius}`,
    );
    check(
      "the LIFE word has air inside the ring",
      many.life?.name &&
        many.life.box.width - many.life.name.box.width >= 10 &&
        many.life.box.height - many.life.name.box.height >= 20,
      `life ${JSON.stringify(many.life?.box)} word ${JSON.stringify(many.life?.name?.box)}`,
    );
    check(
      "the LIFE mark hangs over the page's top edge",
      many.life &&
        many.lens &&
        many.life.box.bottom > many.lens.bottom + 4 &&
        many.life.box.bottom <= many.lens.bottom + 12,
      `life bottom ${many.life?.box.bottom} lens bottom ${many.lens?.bottom}`,
    );
    check(
      "the LIFE mark is not clipped above the strip",
      many.life && many.lens && many.life.box.top >= many.lens.top,
      `life top ${many.life?.box.top} lens top ${many.lens?.top}`,
    );
    check(
      "the lens keeps clear of the rail and the trailing controls",
      many.lens &&
        many.rail &&
        many.trailing &&
        many.lens.left >= many.rail.right &&
        many.lens.right <= many.trailing.left,
      `lens ${JSON.stringify(many.lens)} rail ${JSON.stringify(many.rail)} trailing ${JSON.stringify(many.trailing)}`,
    );
    check(
      "the raised mark is not clipped by its own chrome",
      many.overflow.titlebar === "visible" &&
        many.overflow.switcher === "visible" &&
        many.overflow.tabs === "visible",
      JSON.stringify(many.overflow),
    );

    // The pill is the control's own fill, not a page-ink tab around it: it fills
    // the lens box (no side padding), sits flush with the strip's top edge, and
    // keeps only its bottom corners.
    check(
      "the pill fills the tab's box with no side padding",
      many.tabs &&
        many.lens &&
        many.tabs.box.left === many.lens.left &&
        many.tabs.box.right === many.lens.right &&
        many.tabs.box.top === many.lens.top &&
        many.tabs.box.bottom === many.lens.bottom,
      `tabs ${JSON.stringify(many.tabs?.box)} lens ${JSON.stringify(many.lens)}`,
    );
    check(
      "the pill has square top corners and rounded bottom corners",
      many.tabs &&
        many.tabs.borderTopLeftRadius === "0px" &&
        many.tabs.borderTopRightRadius === "0px" &&
        many.tabs.borderBottomLeftRadius === "8px" &&
        many.tabs.borderBottomRightRadius === "8px",
      `radii ${JSON.stringify(
        many.tabs && {
          topLeft: many.tabs.borderTopLeftRadius,
          topRight: many.tabs.borderTopRightRadius,
          bottomLeft: many.tabs.borderBottomLeftRadius,
          bottomRight: many.tabs.borderBottomRightRadius,
        },
      )}`,
    );
    check(
      "the page-ink flares are gone with the page-ink tab",
      many.lensFillets?.before.display === "none" &&
        many.lensFillets?.after.display === "none",
      JSON.stringify(many.lensFillets),
    );

    const strip = await win.webContents.capturePage({
      x: 0,
      y: 0,
      width: WIDTH,
      height: 110,
    });
    fs.writeFileSync(path.join(artifactsDir, "domain-lens-strip.png"), strip.toPNG());
    const page = await win.webContents.capturePage();
    fs.writeFileSync(path.join(artifactsDir, "domain-lens.png"), page.toPNG());

    // An area is the lens sometimes too: the LIFE mark must keep its ring so the
    // centre still reads as a round button rather than a word in a gap.
    const clicked = await run(`(() => {
      const option = [...document.querySelectorAll(".domain-switcher__tabs .ui-segmented__option")]
        .find((el) => ((el.textContent || "").trim()) === "Health");
      if (!option) return false;
      option.click();
      return true;
    })()`);
    check("the rig selected Health", clicked === true, "no Health option to click");
    await new Promise((resolve) => setTimeout(resolve, 500));
    const selected = await sample();
    report.selected = selected;
    // The inactive LIFE mark is the state the operator meets most: the circle is
    // taller than the strip, so whatever it does not paint shows through it —
    // the strip above the seam, the page below. Capture it here, where an area
    // owns the lens, and keep the picture beside the numbers.
    const selectedStrip = await win.webContents.capturePage({
      x: 0,
      y: 0,
      width: WIDTH,
      height: 110,
    });
    fs.writeFileSync(
      path.join(artifactsDir, "domain-lens-selected.png"),
      selectedStrip.toPNG(),
    );
    check(
      "the LIFE ring stays drawn on an area lens",
      selected.life &&
        selected.life.checked === false &&
        selected.life.borderColor !== "rgba(0, 0, 0, 0)" &&
        selected.options.some((o) => o.text === "Health" && o.checked),
      `life ${JSON.stringify(selected.life)} health ${JSON.stringify(
        selected.options.find((o) => o.text === "Health"),
      )}`,
    );
    // An unfilled circle over the page's top edge is a see-through mark: its top
    // half shows the strip, its bottom half the page. The mark is solid — the
    // strip's own ink — so the operator reads one disc, not a window onto the
    // panes behind it.
    check(
      "the LIFE mark is a solid disc, not a see-through ring",
      selected.life &&
        selected.life.background !== "rgba(0, 0, 0, 0)" &&
        selected.life.background === selected.titlebarBackground,
      `life fill ${selected.life?.background}, strip ink ${selected.titlebarBackground}`,
    );

    // A narrow window cannot show every word beside the rail and the trailing
    // cluster; it must still keep the control inside the strip's two floors
    // rather than pushing either pane's controls off the window.
    win.setContentSize(NARROW, HEIGHT);
    await new Promise((resolve) => setTimeout(resolve, 500));
    const narrow = await sample();
    report.narrow = narrow;
    check(
      "the narrow strip still keeps the lens between its floors",
      narrow.lens &&
        narrow.rail &&
        narrow.trailing &&
        narrow.lens.left >= narrow.rail.right &&
        narrow.lens.right <= narrow.trailing.left,
      `lens ${JSON.stringify(narrow.lens)} rail ${JSON.stringify(narrow.rail)} trailing ${JSON.stringify(narrow.trailing)}`,
    );
    for (const [label, sample] of [
      ["wide strip", many],
      ["narrow strip", narrow],
    ]) {
      check(
        `${label}: the tab is balanced between the rail and the controls`,
        sample.gaps && Math.abs(sample.gaps.left - sample.gaps.right) <= 1,
        JSON.stringify(sample.gaps),
      );
    }
    check(
      "the narrow strip keeps the raised LIFE mark",
      narrow.life &&
        narrow.life.box.width >= 38 &&
        narrow.life.box.bottom > narrow.lens.bottom + 4,
      `life ${JSON.stringify(narrow.life?.box)} lens ${JSON.stringify(narrow.lens)}`,
    );

    // The dock is the pane that can stand under the raised mark: swapped to the
    // leading edge, its column holds the strip's centre, its top edge is the
    // page's, and the mark hangs over that edge. The circle therefore meets the
    // dock's top border at the point that decides whether the mark reads whole
    // or sliced — and the mark must be the surface on top.
    const swapped = await run(`(() => {
      const button = document.querySelector('[data-testid="chat-side-switch"]');
      if (!button) return false;
      button.click();
      return true;
    })()`);
    check(
      "the rig moved the dock to the leading edge",
      swapped === true,
      "no chat-side-switch to press",
    );
    await new Promise((resolve) => setTimeout(resolve, 500));
    const narrowLeft = await sample();
    report.narrowLeft = narrowLeft;
    check(
      "swapped dock: the tab is balanced between the rail and the controls",
      narrowLeft.gaps &&
        Math.abs(narrowLeft.gaps.left - narrowLeft.gaps.right) <= 1,
      JSON.stringify(narrowLeft.gaps),
    );
    check(
      "the dock stands under the mark's overhang",
      narrowLeft.lifeBottomHit?.dockCoversPoint === true,
      JSON.stringify(narrowLeft.lifeBottomHit),
    );
    check(
      "the raised LIFE mark paints over the dock, whole circle",
      narrowLeft.lifeBottomHit?.insideLife === true,
      JSON.stringify(narrowLeft.lifeBottomHit),
    );
    const dockStrip = await win.webContents.capturePage({
      x: 0,
      y: 0,
      width: NARROW,
      height: 110,
    });
    fs.writeFileSync(
      path.join(artifactsDir, "domain-lens-dock.png"),
      dockStrip.toPNG(),
    );

    // At a normal width the lens spells every name. Full-screen chat puts the
    // dock's column under the strip's centre there too, so the same overhang is
    // in play without the narrow fallback's ellipsis. This is the picture the
    // operator reads: whole names, and a circle that is whole over the dock.
    win.setContentSize(WIDTH, HEIGHT);
    await new Promise((resolve) => setTimeout(resolve, 400));
    const focused = await run(`(() => {
      const button = document.querySelector('[data-testid="chat-fullscreen"]');
      if (!button) return false;
      button.click();
      return true;
    })()`);
    check(
      "the rig opened full-screen chat",
      focused === true,
      "no chat-fullscreen to press",
    );
    await new Promise((resolve) => setTimeout(resolve, 500));
    const focus = await sample();
    report.focus = focus;
    for (const option of focus.options) {
      if (!option.name || option.isLife) continue;
      check(
        `the full-screen lens shows "${option.text}" in full`,
        option.name.scrollWidth <= option.name.clientWidth + 1,
        `scrollWidth ${option.name.scrollWidth} on clientWidth ${option.name.clientWidth}`,
      );
    }
    check(
      "the full-screen dock stands under the mark's overhang",
      focus.lifeBottomHit?.dockCoversPoint === true,
      JSON.stringify(focus.lifeBottomHit),
    );
    check(
      "the raised LIFE mark paints over the full-screen dock, whole circle",
      focus.lifeBottomHit?.insideLife === true,
      JSON.stringify(focus.lifeBottomHit),
    );
    check(
      "full-screen: the tab is balanced between the edge and the controls",
      focus.gaps && Math.abs(focus.gaps.left - focus.gaps.right) <= 1,
      JSON.stringify(focus.gaps),
    );
    const focusStrip = await win.webContents.capturePage({
      x: 0,
      y: 0,
      width: WIDTH,
      height: 110,
    });
    fs.writeFileSync(
      path.join(artifactsDir, "domain-lens-focus.png"),
      focusStrip.toPNG(),
    );

    // Leave full-screen, then thin the rail: the left boundary moves from the
    // wide rail's edge to the icon column's, and the two gaps must re-split the
    // freed room equally. The tab follows the rail, not a window line.
    await run(`(() => {
      const button = document.querySelector('[data-testid="chat-fullscreen"]');
      if (!button) return false;
      button.click();
      return true;
    })()`);
    await new Promise((resolve) => setTimeout(resolve, 400));
    const collapsedClicked = await run(`(() => {
      const button = document.querySelector('[data-nav-toggle="chevron"]');
      if (!button) return false;
      button.click();
      return true;
    })()`);
    check(
      "the rig collapsed the rail",
      collapsedClicked === true,
      "no rail collapse control",
    );
    await new Promise((resolve) => setTimeout(resolve, 500));
    const collapsed = await sample();
    report.collapsed = collapsed;
    for (const option of collapsed.options) {
      if (!option.name || option.isLife) continue;
      check(
        `the thin-rail lens shows "${option.text}" in full`,
        option.name.scrollWidth <= option.name.clientWidth + 1,
        `scrollWidth ${option.name.scrollWidth} on clientWidth ${option.name.clientWidth}`,
      );
    }
    check(
      "thin rail: the tab is balanced between the rail and the controls",
      collapsed.gaps && Math.abs(collapsed.gaps.left - collapsed.gaps.right) <= 1,
      JSON.stringify(collapsed.gaps),
    );
    const collapsedStrip = await win.webContents.capturePage({
      x: 0,
      y: 0,
      width: WIDTH,
      height: 110,
    });
    fs.writeFileSync(
      path.join(artifactsDir, "domain-lens-rail-collapsed.png"),
      collapsedStrip.toPNG(),
    );

    const three = await load("all");
    report.three = three;
    for (const option of three.options) {
      if (!option.name || option.isLife) continue;
      check(
        `the three-area lens shows "${option.text}" in full`,
        option.name.scrollWidth <= option.name.clientWidth + 1,
        `scrollWidth ${option.name.scrollWidth} on clientWidth ${option.name.clientWidth}`,
      );
    }
  } catch (error) {
    failures.push(`the rig threw: ${error instanceof Error ? error.stack : error}`);
  }

  report.pass = failures.length === 0;
  const reportFile = path.join(artifactsDir, "domain-lens.json");
  fs.writeFileSync(reportFile, JSON.stringify(report, null, 2));

  console.log("");
  console.log(`report: ${reportFile}`);
  for (const failure of failures) console.log(`FAIL ${failure}`);
  console.log(report.pass ? "domain lens: PASS" : "domain lens: FAIL");

  app.exit(report.pass ? 0 : 1);
}

app.on("window-all-closed", () => {});
app
  .whenReady()
  .then(main)
  .catch((error) => {
    console.error(`domain-lens: ${error instanceof Error ? error.stack : error}`);
    app.exit(1);
  });

setTimeout(() => {
  console.error("domain-lens: timed out after 150s");
  app.exit(1);
}, 150_000);
