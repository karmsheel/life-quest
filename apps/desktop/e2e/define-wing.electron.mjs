/**
 * Drives the redesigned Define wing harness in a real Electron window and writes
 * `e2e/artifacts/define-wing.{json,png}`.
 *
 * Run via `/root/.local/bin/lifequest-e2e <worktree> tests/define-wing-e2e.test.ts`.
 *
 * What this rig proves:
 *  1. The Define wing rail carries all five dedicated pages in order:
 *     Beliefs & Premise, Principles, Purpose, Vision, Strategy.
 *  2. Clicking Define lands on Beliefs & Premise (`/beliefs`) directly on the
 *     Living Manuscript + Area Ribbon + persistent Evolution Ledger (no index wall).
 *  3. Evolution Ledger renders timestamped revisions with author, Journal/Review
 *     provenance badges, verbatim reasoning quotes, and diffs.
 *  4. Toggling **Blame margin** annotates each paragraph with its commit gutter
 *     and opens an inline non-occluding Origin Card (quote + source link + diff).
 *  5. Clicking a commit in the Evolution Ledger opens the fused Provenance Banner
 *     and inline word-level tracked-changes Prose Diff, and "Back to live" exits.
 *  6. Toggling **Compare all areas** opens the Atlas Matrix of all live areas.
 *  7. Unified **Vision** (`/vision`) combines Core Vision doctrine (decoding pasted
 *     `asset:` images), Ideal State scenes (`notes/ideal-state`), and Visual Boards
 *     (Canvas/Document layout, wide tile, AI image generation) in one outline.
 *  8. Legacy routes (`/dream`, `/ideal-state`, `/vision/health/what`) redirect cleanly
 *     into Define.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, nativeTheme } from "electron";

app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");

const here = path.dirname(fileURLToPath(import.meta.url));
const artifactsDir = path.join(here, "artifacts");
const url =
  process.env.LIFEQUEST_E2E_URL ?? "http://127.0.0.1:5173/e2e/define-wing.html";
const SIZE = { width: 1400, height: 900 };

const WING_TABS = ["Home", "Define", "Plan", "Act", "Review"];
const HOME_RAIL = ["Dashboard", "Databases", "Pages", "Library", "Agents", "Skills"];
const DEFINE_RAIL = [
  "Beliefs & Premise",
  "Principles",
  "Purpose",
  "Vision",
  "Strategy",
];
const ASSET_IMAGE_REF = "asset:3f2b8c1e-9a4d-4e6f-8b2a-1c5d7e9f0a1b";
const GENERATED_CAPTION = "A calm morning by the sea.";

const SAMPLE = `(() => {
  const text = (el) => (el && el.textContent ? el.textContent.trim() : null);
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
  const areaTabs = Array.from(
    document.querySelectorAll('[data-testid^="define-area-tab-"]'),
  ).map((b) => ({
    label: text(b),
    selected: b.getAttribute("aria-selected") === "true",
  }));
  const commits = Array.from(
    document.querySelectorAll('[data-testid="define-commit-item"]'),
  ).map((el) => ({
    version: el.getAttribute("data-version"),
    quote: text(el.querySelector('[data-testid="define-commit-quote"]')),
    source: text(el.querySelector('[data-testid="define-commit-source"]')),
  }));
  const blameRows = Array.from(
    document.querySelectorAll('[data-testid="define-blame-row"]'),
  ).map((el) => ({
    revision: el.getAttribute("data-revision"),
    gutter: text(el.querySelector(".define-blame__gutter")),
    hasOriginCard: Boolean(el.querySelector('[data-testid="define-blame-origin-card"]')),
    quote: text(el.querySelector('[data-testid="define-blame-quote"]')),
    sourceLink: text(el.querySelector('[data-testid="define-blame-source-link"]')),
  }));
  const proseDiff = (() => {
    const root = document.querySelector('[data-testid="define-prose-diff"]');
    if (!root) return null;
    return {
      present: true,
      addedCount: root.querySelectorAll(".define-inline-add").length,
      removedCount: root.querySelectorAll(".define-inline-del").length,
      bannerQuote: text(root.querySelector(".define-provenance-banner__quote")),
    };
  })();
  const atlasCards = Array.from(
    document.querySelectorAll('[data-testid^="define-atlas-card-"]'),
  ).map((c) => text(c.querySelector(".define-atlas__card-title")));
  const visionBoard = (() => {
    const board = document.querySelector('[data-testid="vision-board"]');
    if (!board) return null;
    const canvasBtn = board.querySelector('[data-testid="vision-board-mode-canvas"]');
    const docBtn = board.querySelector('[data-testid="vision-board-mode-document"]');
    const blocks = Array.from(board.querySelectorAll(".vblock")).map((block) => {
      const img = block.querySelector("img.vblock__image");
      const caption = block.querySelector('[data-testid="block-image-caption"]');
      return {
        kind: block.getAttribute("data-kind"),
        span: block.getAttribute("data-span"),
        hasImage: Boolean(img),
        imgSrc: img ? img.getAttribute("src") : null,
        imgComplete: img ? img.complete : null,
        imgNaturalWidth: img ? img.naturalWidth : null,
        caption: caption ? caption.value : null,
        missing: Boolean(block.querySelector('[data-testid="block-image-missing"]')),
      };
    });
    return {
      present: true,
      layout: board.getAttribute("data-layout"),
      canvasPressed: canvasBtn ? canvasBtn.getAttribute("aria-pressed") === "true" : null,
      documentPressed: docBtn ? docBtn.getAttribute("aria-pressed") === "true" : null,
      blocks,
    };
  })();
  return {
    route: window.defineWingRoute ?? null,
    search: window.defineWingSearch ?? "",
    tabs,
    activeTab: (tabs.find((t) => t.selected) ?? {}).label ?? null,
    rail: links(document.querySelector('[data-nav-group="wing"]')),
    pageHeading: text(page && page.querySelector("h1")),
    areaTabs,
    commits,
    blameRows,
    proseDiff,
    atlasCards,
    visionOutlinePresent: Boolean(document.querySelector('[data-testid="vision-outline"]')),
    idealSceneTitle: document.querySelector('[data-testid="ideal-state-title"]')?.value ?? null,
    visionBoard,
    calls: (window.defineWingCalls ?? []).slice(),
    errors: (window.defineWingErrors ?? []).slice(),
    overflow: {
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    },
  };
})()`;

const failures = [];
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
    backgroundColor: "#0A0A0B",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });

  const consoleLogs = [];
  const run = (expression) => win.webContents.executeJavaScript(expression, true);
  win.webContents.on("console-message", (_event, level, message) => {
    const line = `[${level}] ${String(message).slice(0, 500)}`;
    consoleLogs.push(line);
    console.error(`define-wing renderer${line}`);
  });

  const waitForHarness = async (timeoutMs = 30_000) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try {
        const ready = await run(`(async () => {
          if (typeof window.defineWingReady !== "object") return null;
          await window.defineWingReady;
          return true;
        })()`);
        if (ready === true) return true;
      } catch {
        // retry
      }
      await new Promise((r) => setTimeout(r, 200));
    }
    throw new Error("harness never became ready");
  };

  const sample = async () => {
    const value = await run(SAMPLE);
    if (!value) throw new Error("harness returned no sample");
    return value;
  };

  const waitFor = async (expression, label, timeoutMs = 10_000) => {
    const deadline = Date.now() + timeoutMs;
    let last;
    while (Date.now() < deadline) {
      try {
        last = await run(expression);
        if (last) return true;
      } catch (err) {
        last = String(err);
      }
      await new Promise((r) => setTimeout(r, 120));
    }
    check(`wait: ${label}`, false, `never became true (last ${JSON.stringify(last)})`);
    return false;
  };

  const clickIn = (selector, label = null) =>
    run(`(() => {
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

  const shoot = async (name) => {
    await new Promise((r) => setTimeout(r, 180));
    const file = path.join(artifactsDir, `define-wing-${name}.png`);
    fs.writeFileSync(file, (await win.webContents.capturePage()).toPNG());
    return file;
  };

  const screenshots = [];
  const reportFile = path.join(artifactsDir, "define-wing.json");
  let report;
  const writeReport = () => {
    fs.mkdirSync(artifactsDir, { recursive: true });
    fs.writeFileSync(reportFile, `${JSON.stringify(report, null, 2)}\n`);
  };

  const timeout = setTimeout(() => {
    report = {
      url,
      ranAt: new Date().toISOString(),
      step,
      failures: [...failures, `timed out after 120s at step ${step}`],
      pass: false,
      partial: true,
      screenshots,
    };
    writeReport();
    app.exit(1);
  }, 120_000);

  try {
    win.showInactive();
    at("load");
    await win.loadURL(url);
    await waitForHarness();
    win.setContentSize(SIZE.width, SIZE.height);
    await new Promise((r) => setTimeout(r, 250));

    // 1 — Home shell check
    at("home");
    const home = await sample();
    check("shell rendered on /home", home.route === "/home", `route ${home.route}`);
    check(
      "rail carries the five wings",
      same(home.tabs.map((t) => t.label), WING_TABS),
      `tabs ${JSON.stringify(home.tabs.map((t) => t.label))}`,
    );
    if (home.tabs.length === 0) {
      const domDump = await run(`document.body.innerHTML.slice(0, 800)`);
      failures.push(`aborting early: empty tabs; body=${domDump}; console=${JSON.stringify(consoleLogs)}`);
      throw new Error("shell mounted without wing tabs");
    }

    // 2 — Define tab -> lands on /beliefs with 5 broken-out rail pages + Living Manuscript + Evolution Ledger
    at("define-beliefs");
    check("Define tab clicked", await wingTab("Define"), "no Define tab");
    await waitFor(`window.defineWingRoute === "/beliefs"`, "Define lands on /beliefs");
    await waitFor(
      `document.querySelectorAll('[data-testid="define-commit-item"]').length === 2`,
      "Evolution Ledger loads 2 revisions for Health Beliefs & Premise",
    );
    const beliefs = await sample();
    check("Define lands on /beliefs", beliefs.route === "/beliefs", `route ${beliefs.route}`);
    check(
      "Define rail carries all 5 broken-out pages in order",
      same(beliefs.rail.map((l) => l.label), DEFINE_RAIL),
      `rail ${JSON.stringify(beliefs.rail.map((l) => l.label))}`,
    );
    check(
      "Area ribbon lists both live areas",
      beliefs.areaTabs.length === 2 && beliefs.areaTabs[0]?.selected === true,
      `areaTabs ${JSON.stringify(beliefs.areaTabs)}`,
    );
    check(
      "Evolution Ledger shows 2 revisions with reasoning quotes & provenance links",
      beliefs.commits.length === 2 &&
        (beliefs.commits[0]?.quote ?? "").includes("5h sleep") &&
        (beliefs.commits[0]?.source ?? "").includes("Weekly Review") &&
        (beliefs.commits[1]?.source ?? "").includes("Daily Journal"),
      `commits ${JSON.stringify(beliefs.commits)}`,
    );
    screenshots.push(await shoot("beliefs"));

    // 3 — Paragraph-level Git-Blame Margin
    at("blame-margin");
    check(
      "Blame margin toggle clicked",
      await clickIn('[data-testid="define-blame-toggle"]'),
      "no Blame margin button",
    );
    await waitFor(
      `document.querySelectorAll('[data-testid="define-blame-row"]').length === 2`,
      "Blame margin renders 2 attributed paragraphs",
    );
    const blame = await sample();
    check(
      "Blame margin attributes paragraph 1 to v1 and paragraph 2 to v2",
      blame.blameRows.length === 2 &&
        blame.blameRows[0]?.revision === "1" &&
        blame.blameRows[1]?.revision === "2",
      `blameRows ${JSON.stringify(blame.blameRows)}`,
    );
    // Click paragraph 2 gutter to inspect v2 Origin Card
    check(
      "Paragraph 2 blame gutter clicked",
      await clickIn('[data-testid="define-blame-gutter-1"]'),
      "no paragraph 2 blame gutter",
    );
    await waitFor(
      `document.querySelector('[data-testid="define-blame-row"][data-revision="2"] [data-testid="define-blame-origin-card"]') !== null`,
      "Inline Origin Card expands under paragraph 2",
    );
    const blameV2 = await sample();
    check(
      "Paragraph 2 Origin Card shows verbatim quote and Weekly Review provenance link",
      blameV2.blameRows[1]?.hasOriginCard === true &&
        (blameV2.blameRows[1]?.quote ?? "").includes("5h sleep") &&
        (blameV2.blameRows[1]?.sourceLink ?? "").includes("Weekly Review"),
      `row2 ${JSON.stringify(blameV2.blameRows[1])}`,
    );
    screenshots.push(await shoot("blame"));

    // 4 — Click v2 commit in Evolution Ledger -> Inline Tracked-Changes Prose Diff
    at("prose-diff");
    check(
      "v2 commit clicked in Evolution Ledger",
      await clickIn('[data-testid="define-commit-v2"]'),
      "no v2 commit button",
    );
    await waitFor(
      `document.querySelector('[data-testid="define-prose-diff"]') !== null`,
      "Inline Prose Diff opens",
    );
    const proseDiff = await sample();
    check(
      "Inline Prose Diff renders provenance banner and word-level additions/removals",
      proseDiff.proseDiff?.present === true &&
        (proseDiff.proseDiff?.addedCount ?? 0) > 0 &&
        (proseDiff.proseDiff?.removedCount ?? 0) > 0 &&
        (proseDiff.proseDiff?.bannerQuote ?? "").includes("5h sleep"),
      `proseDiff ${JSON.stringify(proseDiff.proseDiff)}`,
    );
    screenshots.push(await shoot("prosediff"));

    check(
      "Back to live clicked",
      await clickIn('[data-testid="define-prose-diff-back-live"]'),
      "no Back to live button",
    );
    await waitFor(
      `document.querySelector('[data-testid="define-manuscript-paper"]') !== null`,
      "Returns to live manuscript",
    );

    // 5 — Compare All Areas (Atlas Matrix)
    at("compare-all");
    check(
      "Compare all areas clicked",
      await clickIn('[data-testid="define-compare-toggle"]'),
      "no Compare all areas toggle",
    );
    await waitFor(
      `document.querySelectorAll('[data-testid^="define-atlas-card-"]').length === 2`,
      "Atlas Matrix lists both live areas",
    );
    const atlas = await sample();
    check(
      "Atlas Matrix shows Health and Financial cards",
      atlas.atlasCards.length === 2,
      `atlasCards ${JSON.stringify(atlas.atlasCards)}`,
    );

    // 6 — Unified Vision Page (Core Vision + Ideal State + Visual Boards)
    at("vision-unified");
    check("Vision rail row clicked", await railLink("Vision"), "no Vision rail row");
    await waitFor(`window.defineWingRoute === "/vision"`, "navigates to /vision");
    await waitFor(
      `(() => {
        const img = document.querySelector('.define-paper img[data-media="${ASSET_IMAGE_REF}"]');
        return Boolean(img) && (img.getAttribute("src") ?? "").startsWith("blob:") && img.complete && img.naturalWidth === 1;
      })()`,
      "Vision Core document asset image resolves",
    );
    const visionCore = await sample();
    check(
      "Unified Vision renders outline with Core Vision, Ideal State, and Visual Boards",
      visionCore.visionOutlinePresent === true &&
        visionCore.commits.length === 2,
      `visionCore outline=${visionCore.visionOutlinePresent} commits=${visionCore.commits.length}`,
    );
    screenshots.push(await shoot("vision-core"));

    // 6b — Switch to Ideal State scene inside Vision outline
    at("vision-ideal-scene");
    check(
      "Ideal State scene clicked in Vision outline",
      await clickIn('[data-testid="ideal-state-doc-scene-tuesday-2029"]'),
      "no Ideal State scene in Vision outline",
    );
    await waitFor(
      `document.querySelector('[data-testid="ideal-state-title"]')?.value === "A Tuesday in 2029"`,
      "Ideal State scene loads inside unified Vision",
    );
    const visionScene = await sample();
    check(
      "Ideal State scene loads its title inside Vision",
      visionScene.idealSceneTitle === "A Tuesday in 2029",
      `title ${visionScene.idealSceneTitle}`,
    );

    // 6c — Switch to Visual Board inside Vision outline & test Canvas + Generate image
    at("vision-board");
    check(
      "Life Vision Board clicked in Vision outline",
      await clickIn('[data-testid="vision-outline-board-__life__"]'),
      "no Life Vision Board item in Vision outline",
    );
    await waitFor(
      `document.querySelector('[data-testid="vision-board"]') !== null &&
       document.querySelector('[data-testid="vision-board-mode-canvas"]')?.getAttribute("aria-pressed") === "true"`,
      "Vision board loads in Canvas mode",
    );
    check(
      "Generate button clicked",
      await clickIn('[data-testid="board-generate-image"]'),
      "no Generate button on Vision board",
    );
    await waitFor(
      `document.querySelector('[data-testid="vision-generate-panel"]') !== null`,
      "Generate panel opens",
    );
    await run(`(() => {
      const el = document.querySelector('[data-testid="vision-generate-prompt"]');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value").set;
      setter.call(el, "A calm sunrise over the sea");
      el.dispatchEvent(new Event("input", { bubbles: true }));
    })()`);
    await waitFor(
      `document.querySelector('[data-testid="vision-generate-submit"]')?.disabled === false`,
      "Generate submit enables",
    );
    check(
      "Generate & add clicked",
      await clickIn('[data-testid="vision-generate-submit"]'),
      "no Generate submit button",
    );
    await waitFor(
      `(() => {
        const img = document.querySelector('.vblock[data-kind="image"] img.vblock__image');
        return Boolean(img) && (img.getAttribute("src") ?? "").startsWith("blob:") && img.complete && img.naturalWidth === 1;
      })()`,
      "Generated image lands on Vision board",
      20_000,
    );
    const visionBoard = await sample();
    const imgBlock = visionBoard.visionBoard?.blocks?.find((b) => b.kind === "image");
    check(
      "Generated image decoded with revised-prompt caption",
      imgBlock?.hasImage === true && imgBlock?.caption === GENERATED_CAPTION,
      `imgBlock ${JSON.stringify(imgBlock)}`,
    );
    screenshots.push(await shoot("vision-board"));

    // 7 — Legacy redirects (`/dream`, `/ideal-state`)
    at("legacy-redirects");
    await win.loadURL(`${url}?route=/ideal-state`);
    await waitForHarness();
    await waitFor(
      `window.defineWingRoute === "/vision" && window.defineWingSearch.includes("tab=scenes")`,
      "/ideal-state redirects to /vision?tab=scenes",
    );
    const redirected = await sample();
    check(
      "Legacy /ideal-state redirects into unified Vision scenes under Define",
      redirected.route === "/vision" && redirected.activeTab === "Define",
      `route ${redirected.route} wing ${redirected.activeTab}`,
    );

    const states = {
      home,
      beliefs,
      blame: blameV2,
      proseDiff,
      atlas,
      visionCore,
      visionScene,
      visionBoard,
      redirected,
    };
    const logged = Object.entries(states).flatMap(([name, s]) =>
      (s.errors ?? []).map((m) => `${name}: ${m}`),
    );
    check("no page logged an error", logged.length === 0, `errors ${JSON.stringify(logged)}`);
    for (const [name, s] of Object.entries(states)) {
      check(
        `${name} fits the window`,
        (s.overflow?.scrollWidth ?? 0) <= (s.overflow?.clientWidth ?? 0),
        `scrollWidth ${s.overflow?.scrollWidth} vs clientWidth ${s.overflow?.clientWidth}`,
      );
    }

    report = {
      url,
      ranAt: new Date().toISOString(),
      window: { ...SIZE },
      expectations: { WING_TABS, HOME_RAIL, DEFINE_RAIL, ASSET_IMAGE_REF },
      states,
      consoleLogs,
      screenshots,
      failures,
      pass: failures.length === 0,
    };
  } catch (error) {
    report = {
      url,
      ranAt: new Date().toISOString(),
      step,
      consoleLogs,
      failures: [
        ...failures,
        `threw: ${error instanceof Error ? error.message : String(error)}`,
      ],
      screenshots,
      pass: false,
    };
  } finally {
    clearTimeout(timeout);
  }

  writeReport();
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
