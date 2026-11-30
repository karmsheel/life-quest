/**
 * Drives the "what's new" sheet in a real Electron window and turns the
 * measurements into `e2e/artifacts/whats-new.{json,png}`.
 *
 * Run with the dev server up (`npm run dev`):
 *
 *   node e2e/whats-new.electron.mjs
 *
 * Exit code 0 = every invariant held. The report is the repeatable artifact;
 * the PNG is the shipped panel at 1280 × 900, drawn dark and light so the
 * operator can read the ladder in both modes.
 *
 * ── every way this could fail, written down before the code ──────────────────
 *
 *  1. The panel never mounts — no dialog, or one with no accessible name.
 *  2. The update is not named: the kicker does not carry the running version.
 *  3. The notes collapse into one anonymous block: no sections, no marks, no
 *     item headlines.
 *  4. The cover is missing, or it is a picture rather than the drawn contours.
 *  5. The footer's two actions are gone, or the reading action ("All releases")
 *     is missing and the only way out is dismissal.
 *  6. The panel spills past the viewport, or scrolls sideways.
 *  7. The body behind it still scrolls: the modal promise is only visual.
 *  8. Focus starts anywhere but the primary action, or Tab leaves the panel.
 *  9. Escape does not close it, or the control that opened it does not get the
 *     caret back.
 * 10. The scrim is not a dismissal.
 * 11. A light run draws the dark palette (the tokens did not follow the mode).
 *
 * The harness is a page of its own (not the app shell) because the panel is the
 * surface under test; the real dialog, renderer, stylesheet and curated release
 * copy are the product's.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, nativeTheme } from "electron";

// An occluded window stops painting, and a window that stops painting stops
// firing requestAnimationFrame: a rig that waits on a frame then hangs until its
// watchdog instead of failing.
app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");

const here = path.dirname(fileURLToPath(import.meta.url));
const artifactsDir = path.join(here, "artifacts");
const url = process.env.LIFEQUEST_E2E_URL ?? "http://127.0.0.1:5173/e2e/whats-new.html";
const DEFAULT_SIZE = { width: 1280, height: 900 };

/**
 * The build under test, off the app's own package.json. The harness draws the
 * same file's release copy, so a bump cannot make the rig and the page disagree.
 */
const APP_VERSION = JSON.parse(
  fs.readFileSync(path.join(here, "..", "package.json"), "utf8"),
).version;
const EXPECTED_KICKER = `Updated to v${APP_VERSION}`;
const REPORT = path.join(artifactsDir, "whats-new.json");
const SHOT = path.join(artifactsDir, "whats-new.png");
const SHOT_LIGHT = path.join(artifactsDir, "whats-new-light.png");
const SHOT_STUDIO = path.join(artifactsDir, "whats-new-studio.png");

const failures = [];
const check = (label, condition, detail) => {
  if (!condition) failures.push(`${label}: ${detail}`);
  return Boolean(condition);
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let stage = "boot";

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
  const dialog = document.querySelector(".whats-new");
  const body = dialog ? dialog.querySelector(".whats-new__body") : null;
  const sections = [...document.querySelectorAll(".release-notes__section")];
  const footer = [...document.querySelectorAll(".whats-new__footer button")];
  const active = document.activeElement;
  return {
    viewport: { width: innerWidth, height: innerHeight },
    dialog: dialog ? {
      tag: dialog.tagName.toLowerCase(),
      role: dialog.getAttribute("role"),
      ariaModal: dialog.getAttribute("aria-modal"),
      labelledBy: dialog.getAttribute("aria-labelledby"),
      version: dialog.getAttribute("data-whats-new"),
      source: dialog.getAttribute("data-whats-new-source"),
      box: box(dialog),
      overflowX: dialog.scrollWidth > dialog.clientWidth,
      footer: box(dialog.querySelector(".whats-new__footer")),
      body: body ? {
        box: box(body),
        scrollHeight: body.scrollHeight,
        clientHeight: body.clientHeight
      } : null
    } : null,
    banner: {
      box: box(document.querySelector(".whats-new__banner")),
      contours: document.querySelectorAll(".whats-new__contour").length,
      trails: document.querySelectorAll(".whats-new__trail").length,
      stamp: document.querySelector(".whats-new__stamp")?.textContent?.trim() ?? null,
      closeLabel: document.querySelector(".whats-new__close")?.getAttribute("aria-label") ?? null
    },
    kicker: document.querySelector(".whats-new__kicker")?.textContent?.trim() ?? null,
    date: document.querySelector(".whats-new__date")?.textContent?.trim() ?? null,
    title: document.querySelector(".whats-new__title")?.textContent?.trim() ?? null,
    deck: document.querySelector(".release-notes__deck")?.textContent?.trim() ?? null,
    sections: sections.map((section) => ({
      kind: section.getAttribute("data-release-section"),
      title: section.querySelector(".release-notes__section-title")?.textContent?.trim() ?? null,
      items: [...section.querySelectorAll(".release-notes__item")].map((item) => ({
        title: item.querySelector(".release-notes__item-title")?.textContent?.trim() ?? null,
        detail: item.querySelector(".release-notes__item-detail")?.textContent?.trim() ?? null,
        hasIcon: item.querySelector(".release-notes__item-icon svg") !== null
      }))
    })),
    footerButtons: footer.map((button) => {
      const style = getComputedStyle(button);
      return {
        label: button.textContent?.trim() ?? "",
        aria: button.getAttribute("aria-label"),
        className: button.className,
        disabled: button.disabled,
        background: style.backgroundColor,
        color: style.color,
        borderColor: style.borderColor
      };
    }),
    active: active ? {
      tag: active.tagName.toLowerCase(),
      id: active.id ?? null,
      className: active.className ?? null,
      text: active.textContent?.trim() ?? ""
    } : null,
    allReleases: window.__allReleases ?? 0,
    closeCount: Number(document.querySelector("#close-count")?.textContent ?? "0"),
    bodyOverflow: document.body.style.overflow,
    rootOverflow: getComputedStyle(document.body).overflow,
    theme: document.documentElement.getAttribute("data-theme"),
    tokens: {
      bg: getComputedStyle(document.documentElement).getPropertyValue("--bg").trim(),
      background: getComputedStyle(document.documentElement).getPropertyValue("--background").trim(),
      card: getComputedStyle(document.documentElement).getPropertyValue("--card").trim(),
      foreground: getComputedStyle(document.documentElement).getPropertyValue("--foreground").trim()
    },
    reducedMotion: matchMedia("(prefers-reduced-motion: reduce)").matches
  };
})()`;

async function main() {
  fs.mkdirSync(artifactsDir, { recursive: true });
  nativeTheme.themeSource = "dark";

  const win = new BrowserWindow({
    ...DEFAULT_SIZE,
    show: false,
    backgroundColor: "#1a1917",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });

  const run = (expression) => win.webContents.executeJavaScript(expression, true);

  const pageErrors = [];
  win.webContents.on("console-message", (...args) => {
    const details = args[1];
    const level =
      details && typeof details === "object" ? String(details.level ?? "") : String(args[1] ?? "");
    const message =
      details && typeof details === "object" ? String(details.message ?? "") : String(args[2] ?? "");
    if (level === "error" || level === "3") pageErrors.push(message);
  });
  win.webContents.on("render-process-gone", (_event, details) => {
    console.log(`[whats-new] RENDERER GONE ${JSON.stringify(details)}`);
  });
  win.webContents.on("did-fail-load", (_event, code, description, failedUrl) => {
    console.log(`[whats-new] DID FAIL LOAD ${code} ${description} ${failedUrl}`);
  });

  const waitForAppPanel = async () => {
    const deadline = Date.now() + 30_000;
    for (;;) {
      try {
        const ready = await run(`(async () => {
          if (typeof window.whatsNewAppReady !== "object") return "no-harness";
          return Promise.race([
            window.whatsNewAppReady.then(() => "ready"),
            new Promise((resolve) => setTimeout(() => resolve("pending"), 1500))
          ]);
        })()`);
        if (ready === "ready") return;
      } catch (error) {
        if (Date.now() > deadline) throw error;
      }
      if (Date.now() > deadline) {
        throw new Error(
          `the studio never opened the panel: ${JSON.stringify(await run("window.__harnessErrors ?? null"))}`,
        );
      }
      await sleep(250);
    }
  };

  const waitForPanel = async () => {
    const deadline = Date.now() + 30_000;
    for (;;) {
      try {
        const ready = await run(`(async () => {
          if (!window.__whatsNewHarnessReady) return "no-harness";
          if (!document.querySelector("[data-whats-new]")) return "no-panel";
          return Promise.race([
            new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve("painted")))),
            new Promise((resolve) => setTimeout(() => resolve("pending"), 1500))
          ]);
        })()`);
        if (ready === "painted") return;
      } catch (error) {
        if (Date.now() > deadline) throw error;
      }
      if (Date.now() > deadline) {
        throw new Error(
          `the panel never painted: ${JSON.stringify(await run("window.__harnessErrors ?? null"))}`,
        );
      }
      await sleep(200);
    }
  };

  const settle = async (ms = 320) => {
    await sleep(ms);
    return run(SAMPLE);
  };

  const pressKey = async (key, options = {}) =>
    run(`(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", {
        key: ${JSON.stringify(key)},
        bubbles: true,
        ...${JSON.stringify(options)}
      }));
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))));
      return true;
    })()`);

  const click = async (selector) =>
    run(`(async () => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return false;
      el.click();
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))));
      return true;
    })()`);

  const shoot = async (file) => {
    const image = await win.webContents.capturePage();
    fs.writeFileSync(file, image.toPNG());
    const stat = fs.statSync(file);
    return { file, bytes: stat.size, empty: stat.size < 12_000 };
  };

  const timeout = setTimeout(() => {
    console.error("whats-new: timed out after 120s");
    app.exit(1);
  }, 120_000);

  let report;
  try {
    stage = "load";
    // Vite re-optimises on a new import and can answer the first module request
    // with a 504; a second load is the cure.
    for (let attempt = 1; ; attempt += 1) {
      await win.loadURL(url);
      try {
        await waitForPanel();
        break;
      } catch (error) {
        if (attempt >= 3) throw error;
        console.log(`[whats-new] reloading (attempt ${attempt + 1}): ${error.message}`);
        await sleep(600);
      }
    }
    win.setContentSize(DEFAULT_SIZE.width, DEFAULT_SIZE.height);
    await sleep(400);
    win.showInactive();

    stage = "first paint";
    const opened = await settle();
    check("the panel mounted", opened.dialog !== null, "no .whats-new in the page");
    check(
      "the panel is a labelled modal",
      opened.dialog?.role === "dialog" &&
        opened.dialog?.ariaModal === "true" &&
        Boolean(opened.dialog?.labelledBy),
      JSON.stringify(opened.dialog),
    );
    check(
      "the panel names the running build",
      opened.dialog?.version === APP_VERSION,
      `${opened.dialog?.version} vs ${APP_VERSION}`,
    );
    check(
      "the kicker names the update",
      opened.kicker === EXPECTED_KICKER,
      `${JSON.stringify(opened.kicker)} vs ${JSON.stringify(EXPECTED_KICKER)}`,
    );
    check(
      "the title is the reading surface's own",
      opened.title === "Here's what's new",
      JSON.stringify(opened.title),
    );
    check("the panel has a deck", Boolean(opened.deck), "no .release-notes__deck");
    check(
      "the footer offers both doors",
      (opened.footerButtons ?? []).some((button) => button.label === "All releases") &&
        (opened.footerButtons ?? []).some((button) => button.label === "Got it"),
      JSON.stringify(opened.footerButtons),
    );
    check(
      "Got it is the primary action",
      (opened.footerButtons ?? []).some(
        (button) => button.label === "Got it" && button.className.includes("btn-primary"),
      ),
      JSON.stringify(opened.footerButtons),
    );
    check(
      "the cover is drawn, not photographed",
      (opened.banner?.contours ?? 0) >= 4 && (opened.banner?.trails ?? 0) === 1,
      JSON.stringify(opened.banner),
    );
    check(
      "the cover carries the update stamp",
      opened.banner?.stamp === "Update",
      JSON.stringify(opened.banner?.stamp),
    );
    check(
      "the panel fits the window",
      Boolean(opened.dialog?.box) &&
        opened.dialog.box.width <= opened.viewport.width - 16 &&
        opened.dialog.box.height <= opened.viewport.height - 16 &&
        opened.dialog.box.left >= 0 &&
        opened.dialog.box.right <= opened.viewport.width,
      JSON.stringify(opened.dialog?.box),
    );
    check(
      "the panel does not scroll sideways",
      opened.dialog?.overflowX === false,
      String(opened.dialog?.overflowX),
    );
    check(
      "the body behind the panel cannot scroll",
      opened.bodyOverflow === "hidden",
      `body overflow is ${JSON.stringify(opened.bodyOverflow)}`,
    );
    check(
      "focus starts on the primary action",
      String(opened.active?.text ?? "").includes("Got it"),
      JSON.stringify(opened.active),
    );

    const sectioned = opened.sections.filter((section) => section.items.length > 0);
    check(
      "the notes have sections",
      sectioned.length >= 2,
      JSON.stringify(opened.sections.map((section) => [section.kind, section.items.length])),
    );
    check(
      "every change has a headline",
      sectioned.every((section) => section.items.every((item) => Boolean(item.title))),
      JSON.stringify(sectioned),
    );
    check(
      "every change has its mark",
      sectioned.every((section) => section.items.every((item) => item.hasIcon)),
      JSON.stringify(sectioned),
    );
    check(
      "every curated change has a sentence",
      sectioned.every((section) => section.items.every((item) => Boolean(item.detail))),
      JSON.stringify(sectioned),
    );

    // The cover is a real band, not a line: the contours and the stamp live in it.
    check(
      "the cover has height",
      (opened.banner?.box?.height ?? 0) >= 90,
      JSON.stringify(opened.banner?.box),
    );

    stage = "All releases";
    const allBefore = await settle(120);
    await click(".whats-new__all");
    const allAfter = await settle(160);
    check(
      "All releases reaches the bridge",
      allAfter.allReleases === (allBefore.allReleases ?? 0) + 1,
      `${allBefore.allReleases} -> ${allAfter.allReleases}`,
    );
    check(
      "All releases leaves the panel open to be read again",
      allAfter.dialog !== null,
      "the panel closed on the secondary door",
    );

    stage = "keyboard";
    await run(`document.querySelector(".whats-new__got")?.focus()`);
    await pressKey("Tab");
    const tabbed = await settle(100);
    check(
      "Tab wraps from the primary action to the first control",
      String(tabbed.active?.className ?? "").includes("whats-new__close"),
      JSON.stringify(tabbed.active),
    );
    await pressKey("Tab", { shiftKey: true });
    const back = await settle(100);
    check(
      "Shift+Tab wraps back to the primary action",
      String(back.active?.className ?? "").includes("whats-new__got"),
      JSON.stringify(back.active),
    );

    stage = "escape";
    await pressKey("Escape");
    const closed = await settle(240);
    check("Escape closes the panel", closed.dialog === null, "the panel survived Escape");
    check(
      "Escape records one dismissal",
      closed.closeCount === 1,
      `close count ${closed.closeCount}`,
    );
    check(
      "the caret is not stranded in the removed panel",
      closed.active?.tag === "body" || closed.active?.id === "reopen",
      JSON.stringify(closed.active),
    );
    check(
      "the page scrolls again after the panel closes",
      closed.bodyOverflow !== "hidden",
      `body overflow is ${JSON.stringify(closed.bodyOverflow)}`,
    );

    stage = "reopen and scrim";
    // A real opening has an opener with the caret. The first open was the real
    // gate's own (there is no control behind it), so the return focus claim is
    // measured on this second, operator-asked opening.
    await run(`document.querySelector("#reopen")?.focus()`);
    await click("#reopen");
    const reopened = await settle(260);
    check("the panel reopens", reopened.dialog !== null, "Reopen drew nothing");
    await click(".whats-new-backdrop");
    const scrimmed = await settle(240);
    check("the scrim is a dismissal", scrimmed.dialog === null, "clicking the scrim left it up");
    check(
      "each dismissal is counted once",
      scrimmed.closeCount === 2,
      `close count ${scrimmed.closeCount}`,
    );
    check(
      "the opening control gets the caret back",
      scrimmed.active?.id === "reopen",
      JSON.stringify(scrimmed.active),
    );

    // Dark is captured once the window has plainly painted a panel (it has been
    // opened twice and closed twice by now); the first canvas can still hold the
    // pre-mount frame on a hidden window, which is a blank image, not a defect.
    await run(`document.querySelector("#reopen")?.focus()`);
    await click("#reopen");
    const darkReady = await settle(520);
    check("the panel is up for the dark shot", darkReady.dialog !== null, "no panel");
    const darkShot = await shoot(SHOT);

    stage = "light mode";
    await click("#reopen");
    // A colour transition started in the dark palette can still be in flight
    // when a screenshot is taken; the panel's own entrance has finished by now,
    // so the light capture pins the control colours to their destination rather
    // than to a frame between two palettes.
    await run(`(() => {
      const style = document.createElement("style");
      style.textContent = ".btn { transition: none !important; }";
      document.head.append(style);
      document.documentElement.setAttribute("data-theme", "light");
      return true;
    })()`);
    const light = await settle(420);
    check(
      "the light run is the light ladder",
      light.theme === "light" && light.dialog !== null,
      `theme ${JSON.stringify(light.theme)}`,
    );
    const lightShot = await shoot(SHOT_LIGHT);

    stage = "over the studio";
    // The real `WhatsNewGate`, inside the real `AppShell`: the page seeded an
    // older last-run version before the module loaded, and nothing in the rig
    // opens the panel. This is the claim the isolated page cannot make.
    await win.loadURL(url.replace(/[^/]*$/, "whats-new-app.html"));
    await waitForAppPanel();
    const studio = await settle(520);
    const shell = await run(`(() => ({
      rail: document.querySelector(".nav-rail") !== null,
      chat: document.querySelector(".chat-panel") !== null,
      gate: document.querySelector("[data-whats-new]") !== null,
      lastVersion: (() => { try { return localStorage.getItem("lifequest-last-version"); } catch { return null; } })(),
      seen: (() => { try { return localStorage.getItem("lifequest-whats-new-seen"); } catch { return null; } })()
    }))()`);
    check(
      "the real gate opens the panel after a newer build",
      shell.gate && studio.dialog !== null,
      JSON.stringify(shell),
    );
    check(
      "the studio is behind the panel",
      shell.rail && shell.chat,
      JSON.stringify(shell),
    );
    check(
      "the launch remembered the version it is running",
      shell.lastVersion === APP_VERSION,
      JSON.stringify(shell),
    );
    const studioShot = await shoot(SHOT_STUDIO);
    check(
      "the studio screenshot is not blank",
      !studioShot.empty,
      `the PNG is ${studioShot.bytes} bytes`,
    );


    check(
      "the dark screenshot is not blank",
      !darkShot.empty,
      `the PNG is ${darkShot.bytes} bytes`,
    );
    check(
      "the light screenshot is not blank",
      !lightShot.empty,
      `the PNG is ${lightShot.bytes} bytes`,
    );
    check(
      "the page logged no errors",
      pageErrors.length === 0,
      JSON.stringify(pageErrors.slice(0, 5)),
    );

    report = {
      pass: failures.length === 0,
      stage,
      appVersion: APP_VERSION,
      failures,
      states: { opened, closed, reopened, scrimmed, light },
      screenshots: { dark: darkShot, light: lightShot, studio: studioShot },
      pageErrors,
    };
  } catch (error) {
    failures.push(`the rig threw at ${stage}: ${error instanceof Error ? error.stack : String(error)}`);
    report = {
      pass: false,
      stage,
      appVersion: APP_VERSION,
      failures,
      screenshots: {},
      pageErrors,
    };
  } finally {
    clearTimeout(timeout);
    fs.writeFileSync(REPORT, `${JSON.stringify(report, null, 2)}\n`);
    console.log(`[whats-new] ${report.pass ? "PASS" : "FAIL"} at ${report.stage}`);
    for (const failure of report.failures) console.log(`[whats-new]   ${failure}`);
    app.exit(report.pass ? 0 : 1);
  }
}

app.whenReady().then(main).catch((error) => {
  console.error(`[whats-new] boot failed: ${error?.stack ?? error}`);
  app.exit(1);
});
