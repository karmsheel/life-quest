/**
 * Drives the Define wing harness in a real Electron window and writes
 * `e2e/artifacts/define-wing.{json,png}`.
 *
 * Run with the dev server up (`npm run dev`):
 *
 *   node e2e/define-wing.electron.mjs
 *
 * Exit code 0 = every invariant held. The JSON report is the repeatable
 * artifact: same command, same numbers, no eyeballing the app required.
 *
 * What this rig claims:
 *
 *  1. The wing is called Define. The rail carries exactly
 *     Home / Define / Plan / Act / Review — no tab still says "Vision".
 *  2. The Define wing's rail carries Dream, Vision and Ideal State, and the
 *     Home wing's
 *     rail carries Dashboard / Data / Pages / Documents / Agents / Images — Images
 *     moved to Home, it was not duplicated.
 *  3. Dream lost the Vision & Desire card and kept the other four; Vision
 *     carries exactly that one card, and no page carries a card twice.
 *  4. The Vision card opens the `what` document of its own domain under
 *     `/vision/{slug}/what`, and that editor's Back link returns to `/vision`.
 *  5. The Define tab lands on Dream when nothing is remembered for the wing.
 *  6. Cold loads are owned by `wingForPath`: `/vision/health/what` selects
 *     Define, and `/documents` selects Home.
 *  7. Every card link on Dream points into `/dream/`, so the page did not keep a
 *     What link into a wing it no longer belongs to.
 *
 * NOT covered here: the real vault. The IPC bridge is stubbed, so this rig
 * proves navigation, ownership and the card split — not that a domain's
 * `what.md` loads from disk (that path is unchanged by this change).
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
  process.env.LIFEQUEST_E2E_URL ?? "http://127.0.0.1:5173/e2e/define-wing.html";
const SIZE = { width: 1280, height: 900 };

/** The wings the rail must carry, in order — the rename's whole point. */
const WING_TABS = ["Home", "Define", "Plan", "Act", "Review"];
/** The wing rails, as the operator sees them. */
const HOME_RAIL = ["Dashboard", "Databases", "Pages", "Library", "Agents", "Skills"];
const DEFINE_RAIL = ["Dream", "Vision", "Ideal State"];
/** Dream keeps four of the five doctrine cards; Vision carries the fifth. */
const DREAM_CARDS = ["Beliefs & Premise", "Principles", "Purpose", "Strategy (How)"];
const VISION_CARD = "Vision & Desire";
/** The saved-image reference the health `what` fixture carries (see define-wing.tsx). */
const ASSET_IMAGE_REF = "asset:3f2b8c1e-9a4d-4e6f-8b2a-1c5d7e9f0a1b";
const ASSET_MEDIA_READ = `documentMediaRead:health:${ASSET_IMAGE_REF}`;
/** The caption the stubbed `visionGenerateImage` returns (see define-wing.tsx). */
const GENERATED_CAPTION = "A calm morning by the sea.";

const SAMPLE = `(() => {
  const text = (el) => (el && el.textContent ? el.textContent.trim() : null);
  const image = (img) => ({
    media: img.getAttribute("data-media"),
    src: img.getAttribute("src"),
    alt: img.getAttribute("alt"),
    naturalWidth: img.naturalWidth,
    naturalHeight: img.naturalHeight,
    complete: img.complete,
  });
  const images = (root) =>
    Array.from((root ?? document).querySelectorAll("img[data-media]")).map(image);
  const visionBoard = (() => {
    const board = document.querySelector('[data-testid="vision-board"]');
    if (!board) return null;
    const canvasBtn = board.querySelector('[data-testid="vision-board-mode-canvas"]');
    const docBtn = board.querySelector('[data-testid="vision-board-mode-document"]');
    const blocksWrap = board.querySelector(".vision-board__blocks");
    const blocks = Array.from(board.querySelectorAll(".vblock")).map((block) => {
      const img = block.querySelector("img.vblock__image");
      const caption = block.querySelector('[data-testid="block-image-caption"]');
      return {
        kind: block.getAttribute("data-kind"),
        span: block.getAttribute("data-span"),
        text: block.querySelector(".vblock__text")?.value ?? null,
        hasImage: Boolean(img),
        imgSrc: img ? img.getAttribute("src") : null,
        imgComplete: img ? img.complete : null,
        imgNaturalWidth: img ? img.naturalWidth : null,
        imgAlt: img ? img.getAttribute("alt") : null,
        caption: caption ? caption.value : null,
        missing: Boolean(block.querySelector('[data-testid="block-image-missing"]')),
      };
    });
    return {
      present: true,
      layout: board.getAttribute("data-layout"),
      canvasPressed: canvasBtn ? canvasBtn.getAttribute("aria-pressed") === "true" : null,
      documentPressed: docBtn ? docBtn.getAttribute("aria-pressed") === "true" : null,
      canvasClass: blocksWrap
        ? blocksWrap.classList.contains("vision-board__blocks--canvas")
        : null,
      blocks,
      generateOpen: Boolean(board.querySelector('[data-testid="vision-generate-panel"]')),
      generateError: text(board.querySelector('[data-testid="vision-generate-error"]')),
    };
  })();
  const page = document.querySelector("[data-page-context-root]");
  const links = (root) =>
    Array.from(
      (root ?? document).querySelectorAll(".nav-rail__link:not(.nav-rail__link--sub)"),
    ).map((a) => ({
      label: text(a.querySelector(".nav-rail__label")),
      href: a.getAttribute("href"),
      active: a.classList.contains("nav-rail__link--active"),
    }));
  const tabs = Array.from(
    document.querySelectorAll(".nav-rail__wings .ui-segmented__option"),
  ).map((b) => ({
    label: text(b),
    selected:
      b.getAttribute("aria-checked") === "true" ||
      b.getAttribute("aria-selected") === "true",
  }));
  const groups = Array.from(document.querySelectorAll(".doctrine-index__group")).map((g) => {
    const grid = g.querySelector(".doctrine-index__cards");
    return {
      heading: text(g.querySelector(".doctrine-index__heading")),
      gridColumns: grid ? getComputedStyle(grid).gridTemplateColumns : null,
      cards: Array.from(g.querySelectorAll(".doctrine-index__card")).map((c) => ({
        title: text(c.querySelector(".doctrine-index__card-title")),
        href: c.getAttribute("href"),
        help: text(c.querySelector(".doctrine-index__help")),
        body: text(c.querySelector(".doctrine-index__card-body")),
        images: images(c.querySelector(".doctrine-index__card-body")),
        missingImages: c.querySelectorAll(".doctrine-index__card-body .md-image-missing").length,
      })),
    };
  });
  const back = Array.from(
    document.querySelectorAll("[data-page-context-root] a"),
  ).find((a) => text(a) === "Back");
  const editorBox = document.querySelector(".doc-editor .note-live");
  // The body is one box: it reads as prose until a paragraph is opened, so the
  // note is read off the blocks rather than off a single textarea.
  const editorValue = editorBox
    ? Array.from(editorBox.querySelectorAll("[data-note-block]"))
        .map((el) => {
          const area = el.querySelector("textarea");
          return area ? area.value : (el.textContent || "");
        })
        .join("\\n\\n")
        .trim()
    : null;
  const pageBox = page ? page.querySelector('[data-testid="shell-page"] > *') : null;
  return {
    route: window.defineWingRoute ?? null,
    tabs,
    activeTab: (tabs.find((t) => t.selected) ?? {}).label ?? null,
    rail: links(document.querySelector('[data-nav-group="wing"]')),
    libraryOpen:
      document
        .querySelector('[data-nav-group-row="images"]')
        ?.getAttribute("data-group-open") ?? null,
    libraryChildren: Array.from(
      document.querySelectorAll('[data-nav-group-row="images"] [data-subpage]'),
    ).map((a) => ({
      label: text(a.querySelector(".nav-rail__label")),
      href: a.getAttribute("href"),
      active: a.classList.contains("nav-rail__link--active"),
    })),
    pinned: links(document.querySelector('[data-nav-group="governance"]')),
    pinnedBottom: links(document.querySelector('[data-nav-group="footer"]')),
    visionBoard,
    pageHeading: text(page && page.querySelector("h1")),
    pageRootClass: pageBox ? pageBox.className : null,
    groups,
    editorTitle: text(document.querySelector(".doc-editor__title")),
    editorValue,
    editorImages: editorBox ? images(editorBox) : null,
    editorMissingImages: editorBox
      ? editorBox.querySelectorAll(".md-image-missing").length
      : null,
    editorReadOnly: editorBox ? editorBox.getAttribute("data-read-only") === "true" : null,
    editorBackHref: back ? back.getAttribute("href") : null,
    doctrineHistory: (() => {
      const root = document.querySelector('[data-testid="doctrine-history"]');
      if (!root) return null;
      const toggle = root.querySelector('[data-testid="doctrine-history-toggle"]');
      return {
        present: true,
        expanded: toggle ? toggle.getAttribute("aria-expanded") : null,
        toggleLabel: toggle
          ? text(toggle.querySelector(".doctrine-history__toggle-label"))
          : null,
        items: root.querySelectorAll('[data-testid="doctrine-history-item"]').length,
        notes: Array.from(root.querySelectorAll('[data-testid="doctrine-history-note"]')).map(
          (el) => text(el),
        ),
        added: Array.from(root.querySelectorAll(".doctrine-history__line--added")).map((el) =>
          text(el),
        ),
        removed: Array.from(root.querySelectorAll(".doctrine-history__line--removed")).map((el) =>
          text(el),
        ),
      };
    })(),
    documentsHeading: text(document.querySelector(".documents-page h1")),
    documentsComposer: Boolean(document.querySelector(".documents-page .doc-tree")),
    calls: (window.defineWingCalls ?? []).slice(),
    errors: (window.defineWingErrors ?? []).slice(),
    overflow: {
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    },
  };
})()`;

const failures = [];
/** The last step the rig reached: a watchdog must name where it stopped. */
let step = "start";
const at = (name) => {
  step = name;
};
const check = (name, condition, detail) => {
  if (!condition) failures.push(`${name} — ${detail}`);
  return Boolean(condition);
};

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

async function main() {
  fs.mkdirSync(artifactsDir, { recursive: true });
  nativeTheme.themeSource = "dark";

  const win = new BrowserWindow({
    ...SIZE,
    show: false,
    backgroundColor: "#1a1917",
    // A hidden rig shares the machine with every other rig in the suite, and
    // Chromium throttles a backgrounded window's timers.
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });

  const run = (expression) => win.webContents.executeJavaScript(expression, true);
  win.webContents.on("console-message", (_event, level, message) => {
    console.error(`define-wing renderer[${level}]: ${String(message).slice(0, 500)}`);
  });
  win.webContents.on("did-fail-load", (_event, code, description, failedUrl) => {
    console.error(`define-wing did-fail-load ${code} ${description} ${failedUrl}`);
  });
  win.webContents.on("render-process-gone", (_event, details) => {
    console.error(`define-wing render-process-gone ${JSON.stringify(details)}`);
  });

  // Vite re-optimises dependencies the first time a new import appears and
  // reloads the page when it does, which clears the harness globals mid-wait —
  // so poll instead of assuming the first evaluate lands after the module ran.
  const waitForHarness = async (timeoutMs = 30_000) => {
    const deadline = Date.now() + timeoutMs;
    let lastError = "harness globals never appeared";
    while (Date.now() < deadline) {
      try {
        const ready = await run(`(async () => {
          if (typeof window.defineWingReady !== "object") return null;
          await window.defineWingReady;
          return true;
        })()`);
        if (ready === true) return true;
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

  /**
   * Poll until the named expression is true. Every caller names the state it is
   * waiting for to *change*, so a wait can never resolve against the page it
   * started on.
   */
  const waitFor = async (expression, label, timeoutMs = 10_000) => {
    const deadline = Date.now() + timeoutMs;
    let last;
    while (Date.now() < deadline) {
      try {
        last = await run(expression);
        if (last) return true;
      } catch (error) {
        last = String(error);
      }
      await new Promise((resolve) => setTimeout(resolve, 120));
    }
    check(`wait: ${label}`, false, `never became true (last ${JSON.stringify(last)})`);
    return false;
  };

  /** A real click through the DOM, so React's own handlers run. */
  const clickIn = (selector, label) =>
    run(`(async () => {
      const nodes = Array.from(document.querySelectorAll(${JSON.stringify(selector)}));
      const el = ${JSON.stringify(label)} === null
        ? nodes[0]
        : nodes.find((n) => (n.querySelector(".nav-rail__label")?.textContent ?? n.textContent ?? "").trim() === ${JSON.stringify(label)});
      if (!el) return false;
      el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, view: window }));
      return true;
    })()`);

  const railLink = (label) => clickIn(".nav-rail__link", label);
  const wingTab = (label) => clickIn(".nav-rail__wings .ui-segmented__option", label);
  const firstCard = () => clickIn(".doctrine-index__card", null);

  const shoot = async (name) => {
    const file = path.join(artifactsDir, `define-wing-${name}.png`);
    fs.writeFileSync(file, (await win.webContents.capturePage()).toPNG());
    return file;
  };

  const screenshots = [];
  /** Every `documentMediaRead` the card and the editor sent, for the artifact. */
  let mediaReads = [];
  let report;
  const reportFile = path.join(artifactsDir, "define-wing.json");
  const writeReport = () => {
    fs.mkdirSync(artifactsDir, { recursive: true });
    fs.writeFileSync(reportFile, `${JSON.stringify(report, null, 2)}\n`);
  };
  const timeout = setTimeout(() => {
    // A hang must leave evidence: write what was measured and name the step.
    report = {
      url,
      ranAt: new Date().toISOString(),
      step,
      failures: [...failures, `the run timed out after 120s at step ${step}`],
      pass: false,
      partial: true,
      screenshots: [],
    };
    writeReport();
    console.error(`define-wing: timed out after 120s at step ${step}`);
    app.exit(1);
  }, 120_000);

  try {
    // The harness settles on requestAnimationFrame; a hidden window is throttled
    // and never reaches it, so the window is shown (inactive) before the load.
    win.showInactive();
    at("load");
    await win.loadURL(url);
    at("harness-ready");
    await Promise.race([
      waitForHarness(),
      new Promise((_, reject) =>
        setTimeout(async () => {
          try {
            const dump = await run(`(() => ({
              ready: typeof window.defineWingReady,
              route: window.location.href,
              body: (document.body.innerText || "").slice(0, 400),
              overlay: Boolean(document.querySelector("vite-error-overlay")),
            }))()`);
            console.error(`define-wing readiness dump ${JSON.stringify(dump)}`);
          } catch (error) {
            console.error(`define-wing readiness dump failed ${String(error)}`);
          }
          reject(new Error("readiness dump written"));
        }, 20_000),
      ),
    ]);
    at("first-sample");
    win.setContentSize(SIZE.width, SIZE.height);
    await new Promise((resolve) => setTimeout(resolve, 250));

    // 1 — Home, on the Dashboard: the rail's wing switcher and the Home rail.
    const home = await sample();
    check("shell rendered", home.route === "/home", `route ${home.route}`);
    check(
      "the rail carries the five wings, Define among them",
      same(home.tabs.map((t) => t.label), WING_TABS),
      `tabs ${JSON.stringify(home.tabs.map((t) => t.label))}`,
    );
    check(
      "no wing tab still says Vision",
      !home.tabs.some((t) => t.label === "Vision"),
      `tabs ${JSON.stringify(home.tabs.map((t) => t.label))}`,
    );
    check("Home is the landing wing", home.activeTab === "Home", `active ${home.activeTab}`);
    const wingLabels = (links) =>
      links.map((l) => l.label).filter((label) => label !== "Daily Journal");
    check(
      "the Home rail carries Library, after Pages",
      same(wingLabels(home.rail), HOME_RAIL),
      `rail ${JSON.stringify(wingLabels(home.rail))}`,
    );
    check(
      "Library points at /library from the Home rail",
      home.rail.find((l) => l.label === "Library")?.href === "/library",
      `href ${home.rail.find((l) => l.label === "Library")?.href}`,
    );
    check(
      "the governed shelf and the Log are untouched",
      same(home.pinned.map((l) => l.label), [
        "Notebox",
        "Decisions",
        "Daily Journal",
        "Automations",
        "Customizations",
      ]) && same(home.pinnedBottom.map((l) => l.label), ["Log"]),
      `shelf ${JSON.stringify(home.pinned.map((l) => l.label))} footer ${JSON.stringify(home.pinnedBottom.map((l) => l.label))}`,
    );
    screenshots.push(await shoot("home"));

    // 2 — the Define tab: the wing's default page and its rail.
    at("define-tab");
    check("Define tab clicked", await wingTab("Define"), "no Define tab in the rail switcher");
    await waitFor(
      `window.defineWingRoute === "/dream"`,
      "the Define tab lands on Dream",
    );
    const dream = await sample();
    check("the Define wing landed on Dream", dream.route === "/dream", `route ${dream.route}`);
    check("Define is the active wing", dream.activeTab === "Define", `active ${dream.activeTab}`);
    check(
      "the Define rail carries Dream, Vision and Ideal State",
      same(dream.rail.map((l) => l.label), DEFINE_RAIL),
      `rail ${JSON.stringify(dream.rail.map((l) => l.label))}`,
    );
    check(
      "Dream did not keep Documents",
      !dream.rail.some((l) => l.label === "Documents"),
      `rail ${JSON.stringify(dream.rail.map((l) => l.label))}`,
    );
    check("the Dream page rendered", dream.pageHeading === "Dream", `h1 ${dream.pageHeading}`);
    check(
      "the Dream page is the doctrine page box",
      String(dream.pageRootClass).includes("doctrine-page"),
      `root class ${dream.pageRootClass}`,
    );
    check(
      "the Life lens lists both live areas",
      same(dream.groups.map((g) => g.heading), ["Health", "Financial"]),
      `groups ${JSON.stringify(dream.groups.map((g) => g.heading))}`,
    );
    check(
      "Dream carries the four cards it kept",
      same(dream.groups[0]?.cards.map((c) => c.title), DREAM_CARDS),
      `cards ${JSON.stringify(dream.groups[0]?.cards.map((c) => c.title))}`,
    );
    check(
      "the Principles card opens this domain's principles document under /dream",
      dream.groups[0]?.cards.find((c) => c.title === "Principles")?.href ===
        "/dream/health/principles",
      `cards ${JSON.stringify(dream.groups[0]?.cards.map((c) => [c.title, c.href]))}`,
    );
    check(
      "the Principles card previews its own body",
      (dream.groups[0]?.cards.find((c) => c.title === "Principles")?.body ?? "").includes(
        "(health)",
      ),
      `cards ${JSON.stringify(dream.groups[0]?.cards.map((c) => [c.title, c.body]))}`,
    );
    check(
      "the Vision & Desire card is gone from Dream",
      !dream.groups.some((g) => g.cards.some((c) => c.title === VISION_CARD)),
      `cards ${JSON.stringify(dream.groups.flatMap((g) => g.cards.map((c) => c.title)))}`,
    );
    check(
      "every Dream card links into /dream/",
      dream.groups
        .flatMap((g) => g.cards)
        .every((c) => String(c.href).startsWith("/dream/")),
      `hrefs ${JSON.stringify(dream.groups.flatMap((g) => g.cards.map((c) => c.href)))}`,
    );
    const dreamCols = (dream.groups[0]?.gridColumns ?? "").split(" ").length;
    check(
      "Dream lays its four cards out cleanly (2×2 when narrow, 4-up when wide)",
      dreamCols === 2 || dreamCols === DREAM_CARDS.length,
      `grid-template-columns ${dream.groups[0]?.gridColumns}`,
    );
    check(
      "an empty domain still coaches instead of showing a blank card",
      dream.groups[1]?.cards.every((c) => (c.help ?? "").length > 0),
      `financial help ${JSON.stringify(dream.groups[1]?.cards.map((c) => c.help))}`,
    );
    screenshots.push(await shoot("dream"));

    // 3 — the Vision page in the same wing.
    check("Vision rail row clicked", await railLink("Vision"), "no Vision row in the Define rail");
    await waitFor(`window.defineWingRoute === "/vision"`, "the Vision page");
    await waitFor(
      `(() => {
        const img = document.querySelector('.doctrine-index__card-body img[data-media="${ASSET_IMAGE_REF}"]');
        return Boolean(img) && (img.getAttribute("src") ?? "").startsWith("blob:") && img.complete && img.naturalWidth === 1;
      })()`,
      "the asset image on the Vision card to resolve",
    );
    const vision = await sample();
    check("the Vision page is at /vision", vision.route === "/vision", `route ${vision.route}`);
    check("the Vision page belongs to Define", vision.activeTab === "Define", `active ${vision.activeTab}`);
    check("the Vision page rendered", vision.pageHeading === "Vision", `h1 ${vision.pageHeading}`);
    check(
      "the Define rail still reads Dream, Vision, Ideal State",
      same(vision.rail.map((l) => l.label), DEFINE_RAIL),
      `rail ${JSON.stringify(vision.rail.map((l) => l.label))}`,
    );
    check(
      "Vision carries exactly one card",
      same(vision.groups[0]?.cards.map((c) => c.title), [VISION_CARD]),
      `cards ${JSON.stringify(vision.groups[0]?.cards.map((c) => c.title))}`,
    );
    check(
      "no other doctrine card followed it to Vision",
      vision.groups[0]?.cards.length === 1,
      `cards ${JSON.stringify(vision.groups[0]?.cards.map((c) => c.title))}`,
    );
    check(
      "the Vision card opens this domain's what document under /vision",
      vision.groups[0]?.cards[0]?.href === "/vision/health/what",
      `href ${vision.groups[0]?.cards[0]?.href}`,
    );
    check(
      "the card previews the document's own body",
      (vision.groups[0]?.cards[0]?.body ?? "").includes("(health)"),
      `body ${vision.groups[0]?.cards[0]?.body}`,
    );
    check(
      "the one-card grid is one column wide",
      (vision.groups[0]?.gridColumns ?? "").split(" ").length === 1,
      `grid-template-columns ${vision.groups[0]?.gridColumns}`,
    );
    const visionCard = vision.groups[0]?.cards[0];
    const visionImages = visionCard?.images ?? [];
    check(
      "the Vision card draws the pasted asset image",
      visionImages.length === 1 && visionImages[0]?.media === ASSET_IMAGE_REF,
      `images ${JSON.stringify(visionImages)}`,
    );
    check(
      "the Vision card's asset image resolved to a decoded blob URL",
      visionImages[0]?.src?.startsWith("blob:") === true &&
        visionImages[0]?.complete === true &&
        visionImages[0]?.naturalWidth === 1,
      `image ${JSON.stringify(visionImages[0])}`,
    );
    check(
      "the Vision card did not replace the asset image with a missing marker",
      visionCard?.missingImages === 0,
      `missing ${visionCard?.missingImages}`,
    );
    screenshots.push(await shoot("vision"));

    // 3b — the Vision board on the same page: Canvas/Document layout, a wide
    // tile, and AI image generation through the stubbed sealed bridge.
    await waitFor(
      `document.querySelector('[data-testid="vision-board"]') !== null &&
        document.querySelector('[data-testid="vision-board-mode-canvas"]')?.getAttribute("aria-pressed") === "true"`,
      "the Vision board to load in Canvas mode",
    );
    const boardLoaded = await sample();
    check(
      "the Vision board opened in Canvas mode",
      boardLoaded.visionBoard?.canvasPressed === true &&
        boardLoaded.visionBoard?.documentPressed === false &&
        boardLoaded.visionBoard?.layout === "canvas",
      `visionBoard ${JSON.stringify(boardLoaded.visionBoard)}`,
    );
    check(
      "Vision board Document clicked",
      await clickIn('[data-testid="vision-board-mode-document"]', null),
      "no Document mode button on the Vision board",
    );
    await waitFor(
      `document.querySelector('[data-testid="vision-board-mode-document"]')?.getAttribute("aria-pressed") === "true" &&
        document.querySelector('[data-testid="vision-board"]')?.getAttribute("data-layout") === "document"`,
      "the Vision board to switch to Document layout",
    );
    check(
      "Vision board Canvas clicked",
      await clickIn('[data-testid="vision-board-mode-canvas"]', null),
      "no Canvas mode button on the Vision board",
    );
    await waitFor(
      `document.querySelector('[data-testid="vision-board-mode-canvas"]')?.getAttribute("aria-pressed") === "true" &&
        document.querySelector('[data-testid="vision-board"]')?.getAttribute("data-layout") === "canvas"`,
      "the Vision board to switch back to Canvas layout",
    );
    check(
      "board Add Text clicked",
      await clickIn('[data-testid="board-add-text"]', null),
      "no Add Text button on the Vision board",
    );
    await waitFor(
      `document.querySelector('.vblock[data-kind="text"]') !== null &&
        document.querySelector(".vision-board__blocks")?.classList.contains("vision-board__blocks--canvas") === true`,
      "a text block to appear on the Vision board in Canvas mode",
    );
    check(
      "block Expand tile clicked",
      await run(`(() => {
        const block = document.querySelector('.vblock[data-kind="text"]');
        const btn = block ? block.querySelector('[data-testid="block-toggle-span"]') : null;
        if (!btn) return false;
        btn.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, view: window }));
        return true;
      })()`),
      "no Expand tile control on the text block",
    );
    await waitFor(
      `document.querySelector('.vblock[data-kind="text"]')?.getAttribute("data-span") === "2"`,
      "the text block to toggle to a two-column span",
    );
    const wideBoard = await sample();
    check(
      "the Vision board text block is a wide two-column tile",
      wideBoard.visionBoard?.blocks?.some((block) => block.kind === "text" && block.span === "2") === true,
      `blocks ${JSON.stringify(wideBoard.visionBoard?.blocks)}`,
    );

    check(
      "Generate button clicked",
      await clickIn('[data-testid="board-generate-image"]', null),
      "no Generate button on the Vision board",
    );
    await waitFor(
      `document.querySelector('[data-testid="vision-generate-panel"]') !== null`,
      "the Generate panel to open",
    );
    check(
      "the Generate panel opened with the default model/size and a disabled submit",
      await run(`(() => {
        const prompt = document.querySelector('[data-testid="vision-generate-prompt"]');
        const size = document.querySelector('[data-testid="vision-generate-size"]');
        const model = document.querySelector('[data-testid="vision-generate-model"]');
        const submit = document.querySelector('[data-testid="vision-generate-submit"]');
        return Boolean(prompt && size && model && submit) &&
          model.value === "gpt-image-1" &&
          size.value === "1024x1024" &&
          submit.disabled === true;
      })()`),
      "Generate panel controls missing or defaults wrong",
    );
    check(
      "the Generate prompt filled",
      await run(`(() => {
        const el = document.querySelector('[data-testid="vision-generate-prompt"]');
        if (!el) return false;
        const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value").set;
        setter.call(el, "A calm sunrise over the sea");
        el.dispatchEvent(new Event("input", { bubbles: true }));
        return true;
      })()`),
      "no prompt textarea in the Generate panel",
    );
    await waitFor(
      `document.querySelector('[data-testid="vision-generate-submit"]')?.disabled === false`,
      "Generate & add to enable once the prompt is non-empty",
    );
    check(
      "Generate & add clicked",
      await clickIn('[data-testid="vision-generate-submit"]', null),
      "no Generate & add button in the Generate panel",
    );
    await waitFor(
      `document.querySelector('[data-testid="vision-generate-panel"]') === null &&
        (() => {
          const img = document.querySelector('.vblock[data-kind="image"] img.vblock__image');
          return Boolean(img) &&
            (img.getAttribute("src") ?? "").startsWith("blob:") &&
            img.complete &&
            img.naturalWidth === 1;
        })()`,
      "the generated picture to land on the Vision canvas and decode",
      20_000,
    );
    const generatedBoard = await sample();
    const generatedBlocks = generatedBoard.visionBoard?.blocks ?? [];
    const generatedImage = generatedBlocks.find((block) => block.kind === "image");
    check(
      "the generated picture block is on the Vision canvas and decodes",
      generatedImage?.hasImage === true &&
        String(generatedImage?.imgSrc ?? "").startsWith("blob:") === true &&
        generatedImage?.imgComplete === true &&
        generatedImage?.imgNaturalWidth === 1 &&
        generatedImage?.missing === false,
      `image ${JSON.stringify(generatedImage)}`,
    );
    check(
      "the generated picture block carries the revised-prompt caption",
      generatedImage?.caption === GENERATED_CAPTION,
      `caption ${JSON.stringify(generatedImage?.caption)}`,
    );
    check(
      "the Generate panel closed after the picture landed",
      generatedBoard.visionBoard?.generateOpen === false &&
        generatedBoard.visionBoard?.generateError === null,
      `visionBoard ${JSON.stringify(generatedBoard.visionBoard)}`,
    );
    check(
      "the Vision board keeps the wide text tile beside the generated image in Canvas mode",
      generatedBlocks.some((block) => block.kind === "text" && block.span === "2") &&
        generatedBoard.visionBoard?.canvasClass === true,
      `blocks ${JSON.stringify(generatedBlocks)}`,
    );
    check(
      "visionGenerateImage was called with the prompt, default size and model",
      (generatedBoard.calls ?? []).includes(
        "visionGenerateImage:1024x1024:gpt-image-1:A calm sunrise over the sea",
      ),
      `calls ${JSON.stringify(generatedBoard.calls)}`,
    );
    screenshots.push(await shoot("vision-canvas"));

    // 4 — the card into the editor, and back out of it.
    check("Vision card clicked", await firstCard(), "no doctrine card to click");
    await waitFor(
      `document.querySelector(".doc-editor__title") !== null`,
      "the Vision & Desire editor",
    );
    await waitFor(
      `(() => {
        const img = document.querySelector('.doc-editor .note-live img[data-media="${ASSET_IMAGE_REF}"]');
        return Boolean(img) && (img.getAttribute("src") ?? "").startsWith("blob:") && img.complete && img.naturalWidth === 1;
      })()`,
      "the asset image in the document editor to resolve",
    );
    const editor = await sample();
    check(
      "the editor is the what route of that domain",
      editor.route === "/vision/health/what",
      `route ${editor.route}`,
    );
    check(
      "the editor opened the Vision & Desire document",
      editor.editorTitle === "Vision & Desire · Health",
      `title ${editor.editorTitle}`,
    );
    check(
      "the editor read that domain's what document, and only it",
      editor.calls.includes("health:what"),
      `documentGet calls ${JSON.stringify(editor.calls)}`,
    );
    check(
      "the editor holds the vision body, not another kind's",
      editor.editorValue === "A calm, strong body at 60. (health)",
      `body ${JSON.stringify(editor.editorValue)}`,
    );
    check(
      "the editor's Back returns to the Vision page",
      editor.editorBackHref === "/vision",
      `back href ${editor.editorBackHref}`,
    );
    const editorImages = editor.editorImages ?? [];
    check(
      "the document editor draws the pasted asset image",
      editorImages.length === 1 && editorImages[0]?.media === ASSET_IMAGE_REF,
      `images ${JSON.stringify(editorImages)}`,
    );
    check(
      "the editor's asset image resolved to a decoded blob URL",
      editorImages[0]?.src?.startsWith("blob:") === true &&
        editorImages[0]?.complete === true &&
        editorImages[0]?.naturalWidth === 1,
      `image ${JSON.stringify(editorImages[0])}`,
    );
    check(
      "the editor did not replace the asset image with a missing marker",
      editor.editorMissingImages === 0,
      `missing ${editor.editorMissingImages}`,
    );
    mediaReads = await run(`(window.defineWingMediaReads ?? []).slice()`);
    check(
      "both the card and the editor read the asset through documentMediaRead",
      mediaReads.filter((call) => call === ASSET_MEDIA_READ).length >= 2,
      `media reads ${JSON.stringify(mediaReads)}`,
    );

    // 4b — the Evolution timeline: collapsed by default, expands to notes + diff.
    const collapsedHistory = editor.doctrineHistory;
    check(
      "the editor draws a collapsed Evolution section",
      collapsedHistory?.present === true &&
        collapsedHistory?.expanded === "false" &&
        collapsedHistory?.toggleLabel === "Evolution · 2" &&
        collapsedHistory?.items === 0,
      `history ${JSON.stringify(collapsedHistory)}`,
    );
    check(
      "Evolution toggle clicked",
      await clickIn('[data-testid="doctrine-history-toggle"]', null),
      "no Evolution toggle in the document editor",
    );
    await waitFor(
      `document.querySelector('[data-testid="doctrine-history-toggle"]')?.getAttribute("aria-expanded") === "true"`,
      "the Evolution panel to expand",
    );
    const expandedEditor = await sample();
    const expandedHistory = expandedEditor.doctrineHistory;
    check(
      "the expanded Evolution panel lists both revisions",
      expandedHistory?.expanded === "true" && expandedHistory?.items === 2,
      `history ${JSON.stringify(expandedHistory)}`,
    );
    check(
      "the expanded Evolution panel shows the reflection note",
      (expandedHistory?.notes ?? []).some(
        (note) => (note ?? "").includes("Added swimming after it kept me consistent."),
      ),
      `notes ${JSON.stringify(expandedHistory?.notes)}`,
    );
    check(
      "the expanded Evolution panel draws added and removed diff lines",
      (expandedHistory?.added ?? []).some((line) => (line ?? "").includes("+ Swim twice a week.")) &&
        (expandedHistory?.removed ?? []).some((line) => (line ?? "").includes("- Be fit.")),
      `added ${JSON.stringify(expandedHistory?.added)} removed ${JSON.stringify(expandedHistory?.removed)}`,
    );
    await run(`(async () => {
      document.querySelector('[data-testid="doctrine-history"]')?.scrollIntoView({ block: "nearest" });
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    })()`);
    screenshots.push(await shoot("evolution"));

    check(
      "Back clicked",
      await run(`(async () => {
        const back = Array.from(document.querySelectorAll("[data-page-context-root] a"))
          .find((a) => (a.textContent ?? "").trim() === "Back");
        if (!back) return false;
        back.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, view: window }));
        return true;
      })()`),
      "no Back link on the editor",
    );
    await waitFor(`window.defineWingRoute === "/vision"`, "Back returns to /vision");
    const backOnVision = await sample();
    check(
      "Back landed on the Vision page",
      backOnVision.route === "/vision" && backOnVision.pageHeading === "Vision",
      `route ${backOnVision.route}, h1 ${backOnVision.pageHeading}`,
    );

    // 5 — Library, and the Documents page nested under it.
    check("Home tab clicked", await wingTab("Home"), "no Home tab in the rail switcher");
    await waitFor(`window.defineWingRoute === "/home"`, "the Home wing");
    check(
      "Library group fold clicked",
      await run(`(() => {
        const btn = document.querySelector('[data-nav-group-row="images"] .nav-rail__group-toggle');
        if (!btn) return false;
        btn.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, view: window }));
        return true;
      })()`),
      "no Library group fold in the Home rail",
    );
    await waitFor(
      `document.querySelector('[data-nav-group-row="images"]')?.getAttribute("data-group-open") === "true"`,
      "the Library group opens",
    );
    const library = await sample();
    check(
      "the Library group opened on the rail",
      library.libraryOpen === "true",
      `data-group-open ${library.libraryOpen}`,
    );
    check(
      "the Library group lists Documents, Daily Journal and About Me",
      same(
        library.libraryChildren.map((c) => c.label),
        ["Documents", "Daily Journal", "About Me"],
      ),
      `children ${JSON.stringify(library.libraryChildren.map((c) => c.label))}`,
    );
    check(
      "Documents points at /documents under Library",
      library.libraryChildren.find((c) => c.label === "Documents")?.href === "/documents",
      `href ${library.libraryChildren.find((c) => c.label === "Documents")?.href}`,
    );
    check(
      "Documents rail row clicked",
      await clickIn(".nav-rail__link--sub", "Documents"),
      "no Documents sub-page row under Library",
    );
    await waitFor(
      `document.querySelector(".documents-page h1") !== null`,
      "the Documents page",
    );
    const documents = await sample();
    check("Documents is at /documents", documents.route === "/documents", `route ${documents.route}`);
    check(
      "Documents is owned by the Home wing",
      documents.activeTab === "Home",
      `active ${documents.activeTab}`,
    );
    check(
      "the Documents page rendered",
      documents.documentsHeading === "Documents" && documents.documentsComposer,
      `h1 ${documents.documentsHeading}, composer ${documents.documentsComposer}`,
    );
    check(
      "the Home rail still carries the Library section",
      same(documents.rail.map((l) => l.label), HOME_RAIL),
      `rail ${JSON.stringify(documents.rail.map((l) => l.label))}`,
    );
    screenshots.push(await shoot("documents"));

    // 6 — the cold loads: the wing table, not the session, owns these routes.
    await win.loadURL(`${url}?route=/vision/health/what`);
    at("second-harness");
    await waitForHarness();
    await waitFor(
      `document.querySelector(".doc-editor__title") !== null`,
      "the deep-linked Vision editor",
    );
    const deepVision = await sample();
    check(
      "a cold load of /vision/:slug/:what selects Define",
      deepVision.activeTab === "Define",
      `active ${deepVision.activeTab}`,
    );
    check(
      "the deep-linked editor opened the vision document",
      deepVision.editorTitle === "Vision & Desire · Health",
      `title ${deepVision.editorTitle}`,
    );
    check(
      "the Define rail is the one the deep link shows",
      same(deepVision.rail.map((l) => l.label), DEFINE_RAIL),
      `rail ${JSON.stringify(deepVision.rail.map((l) => l.label))}`,
    );

    await win.loadURL(`${url}?route=/documents`);
    await waitForHarness();
    await waitFor(
      `document.querySelector(".documents-page h1") !== null`,
      "the deep-linked Documents page",
    );
    const deepDocuments = await sample();
    check(
      "a cold load of /documents selects Home",
      deepDocuments.activeTab === "Home",
      `active ${deepDocuments.activeTab}`,
    );
    check(
      "the Home rail is the one the deep link shows",
      same(deepDocuments.rail.map((l) => l.label), HOME_RAIL),
      `rail ${JSON.stringify(deepDocuments.rail.map((l) => l.label))}`,
    );

    // 7 — nothing threw on the way, and nothing spilled out of the window.
    const states = {
      home,
      dream,
      vision,
      boardLoaded,
      wideBoard,
      generatedBoard,
      editor,
      editorExpanded: expandedEditor,
      documents,
      deepVision,
      deepDocuments,
    };
    const logged = Object.entries(states).flatMap(([step, state]) =>
      (state.errors ?? []).map((message) => `${step}: ${message}`),
    );
    check(
      "no page logged an error",
      logged.length === 0,
      `errors ${JSON.stringify(logged)}`,
    );
    for (const [step, state] of Object.entries(states)) {
      check(
        `${step} fits the window`,
        (state.overflow?.scrollWidth ?? 0) <= (state.overflow?.clientWidth ?? 0),
        `scrollWidth ${state.overflow?.scrollWidth} vs clientWidth ${state.overflow?.clientWidth}`,
      );
    }

    report = {
      url,
      ranAt: new Date().toISOString(),
      window: { ...SIZE },
      expectations: {
        WING_TABS,
        HOME_RAIL,
        DEFINE_RAIL,
        DREAM_CARDS,
        VISION_CARD,
        ASSET_IMAGE_REF,
      },
      mediaReads,
      states,
      screenshots,
      failures,
      pass: failures.length === 0,
    };
  } catch (error) {
    report = {
      url,
      ranAt: new Date().toISOString(),
      failures: [
        ...failures,
        `threw: ${error instanceof Error ? error.message : String(error)}`,
      ],
      pass: false,
    };
  } finally {
    clearTimeout(timeout);
  }

  writeReport();

  // The wing map, as the run read it: one row per step, so the rename and the
  // card split are legible without opening the JSON.
  const rows = [["step", "route", "wing", "rail", "page", "cards"]];
  for (const [step, state] of Object.entries(report.states ?? {})) {
    rows.push([
      step,
      String(state.route ?? "—"),
      String(state.activeTab ?? "—"),
      (state.rail ?? []).map((l) => l.label).join(", ") || "—",
      String(state.pageHeading ?? "—"),
      (state.groups ?? [])
        .flatMap((g) => g.cards.map((c) => c.title))
        .join(" | ") || "—",
    ]);
  }
  const widths = rows[0].map((_, i) => Math.max(...rows.map((row) => row[i].length)));
  for (const row of rows) {
    console.log(row.map((cell, i) => cell.padEnd(widths[i])).join("  "));
  }

  console.log("");
  console.log(`report: ${reportFile}`);
  for (const failure of report.failures ?? []) console.log(`FAIL ${failure}`);
  console.log(report.pass ? "define wing: PASS" : "define wing: FAIL");

  app.exit(report.pass ? 0 : 1);
}

app.on("window-all-closed", () => {});

app
  .whenReady()
  .then(main)
  .catch((error) => {
    console.error(`define-wing: ${error instanceof Error ? error.stack : error}`);
    app.exit(1);
  });
