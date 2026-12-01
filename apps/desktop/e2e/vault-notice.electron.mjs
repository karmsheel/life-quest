/**
 * Drives the vault notice harness in a real Electron window and turns the
 * measurements into `e2e/artifacts/vault-notice.{json,png}`.
 *
 * Run with the dev server up (`npm run dev`):
 *
 *   node e2e/vault-notice.electron.mjs
 *
 * Exit code 0 = every invariant held. The JSON report is the repeatable
 * artifact: same command, same numbers, no eyeballing the app required.
 *
 * The harness raises the notice through main's own signal (`onVaultFileChanged`,
 * the listener the focus check feeds), so nothing here is a test-only prop.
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
  process.env.LIFEQUEST_E2E_URL ?? "http://127.0.0.1:5173/e2e/vault-notice.html";
const DEFAULT_SIZE = { width: 1280, height: 900 };
const NARROW_SIZE = { width: 760, height: 800 };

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
  const read = (el) => {
    if (!el) return null;
    const style = getComputedStyle(el);
    return {
      box: box(el),
      className: el.className,
      position: style.position,
      background: style.backgroundColor,
      borderTopColor: style.borderTopColor,
      borderRadius: style.borderTopLeftRadius,
      boxShadow: style.boxShadow,
      text: (el.textContent || "").replace(/\\s+/g, " ").trim()
    };
  };
  const notice = document.querySelector(".vault-notice");
  const strip = document.querySelector(".vault-stale-banner");
  const action = notice?.querySelector(".vault-notice__action") ?? null;
  const dismiss = notice?.querySelector(".vault-notice__dismiss") ?? null;

  // The elevated surface, read back as the browser computes it, so the notice's
  // own background can be compared to the token instead of to a guess.
  const probe = document.createElement("div");
  probe.style.cssText = "position:absolute;left:-9999px;top:0;background:var(--bg-elevated);border:1px solid var(--border-soft)";
  document.body.appendChild(probe);
  const tokenElevated = getComputedStyle(probe).backgroundColor;
  const tokenBorder = getComputedStyle(probe).borderTopColor;
  probe.remove();

  return {
    viewport: { width: window.innerWidth, height: window.innerHeight },
    tokens: {
      titlebarHeight: px(root.getPropertyValue("--window-titlebar-height")),
      elevated: tokenElevated,
      borderSoft: tokenBorder
    },
    titlebar: box(document.querySelector(".window-titlebar")),
    trailing: box(document.querySelector(".window-titlebar__trailing")),
    page: box(document.querySelector("[data-rig-page]")),
    notice: read(notice),
    strip: read(strip),
    action: action
      ? {
          box: box(action),
          text: (action.textContent || "").trim(),
          disabled: Boolean(action.disabled)
        }
      : null,
    dismiss: dismiss
      ? { box: box(dismiss), label: dismiss.getAttribute("aria-label") }
      : null,
    overflow: {
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth
    },
    snapshotCalls: window.vaultNoticeHarness?.snapshotCalls?.() ?? -1
  };
})()`;

const failures = [];
const check = (label, condition, detail) => {
  if (!condition) failures.push(`${label}: ${detail}`);
  return Boolean(condition);
};

const overlaps = (a, b) =>
  Boolean(a && b) &&
  a.left < b.right &&
  a.right > b.left &&
  a.top < b.bottom &&
  a.bottom > b.top;

async function main() {
  fs.mkdirSync(artifactsDir, { recursive: true });

  // The rig opens a real window on the operator's desktop: paint it in the
  // theme the app itself defaults to so a test run is not a white sheet
  // flashing across the screen.
  nativeTheme.themeSource = "dark";

  const win = new BrowserWindow({
    ...DEFAULT_SIZE,
    show: false,
    backgroundColor: "#1a1917",
    // A hidden rig shares the machine with every other rig in the suite, and
    // Chromium throttles a backgrounded window's timers. Painting is the switch
    // above.
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });

  const run = (expression) => win.webContents.executeJavaScript(expression, true);
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  /** Errors the page reported; empty is the normal case. */
  const rendererErrors = [];

  // Vite re-optimises dependencies the first time a new import appears and
  // reloads the page when it does, which clears the harness globals mid-wait —
  // so poll instead of assuming the first evaluate lands after the module ran.
  // Renderer errors are the only way to tell "the shell never mounted" from
  // "the notice never rendered", and a rig that hides them fails with a
  // geometry complaint about an empty page.
  win.webContents.on("console-message", (event) => {
    if (event.level === "error") rendererErrors.push(String(event.message));
  });

  const waitForHarness = async (timeoutMs = 60_000) => {
    const deadline = Date.now() + timeoutMs;
    let lastError = "harness globals never appeared";
    while (Date.now() < deadline) {
      try {
        // A boolean, never a promise: awaiting an unsettled page promise is how
        // a rig hangs into its watchdog instead of failing.
        const state = await run(`(() => {
          const errors = window.__harnessErrors ?? [];
          return {
            ready: window.vaultNoticeHarnessReady === true ? true : null,
            errors,
            state: window.vaultNoticeHarnessState?.() ?? null
          };
        })()`);
        if (state?.ready === true) return;
        lastError = `harness not ready yet: ${JSON.stringify(state?.state)}` +
          (state?.errors?.length ? ` errors: ${state.errors.join(" | ")}` : "");
      } catch (error) {
        lastError = String(error);
      }
      await sleep(250);
    }
    throw new Error(`harness never became ready: ${lastError}`);
  };

  const sample = async (attempt = 0) => {
    let value;
    try {
      value = await run(SAMPLE);
    } catch (error) {
      if (attempt >= 2) throw error;
      await sleep(250);
      return sample(attempt + 1);
    }
    if (!value) throw new Error("harness returned no sample");
    return value;
  };

  /** Fire main's change signal and wait for the notice to paint. */
  const raiseNotice = async () => {
    await run("window.vaultNoticeHarness.fireFileChanged(); true");
    const deadline = Date.now() + 4000;
    while (Date.now() < deadline) {
      const up = await run(
        `Boolean(document.querySelector(".vault-notice") || document.querySelector(".vault-stale-banner"))`,
      );
      if (up) {
        await sleep(150);
        return sample();
      }
      await sleep(100);
    }
    return sample();
  };

  /** Wait for the notice to leave the DOM. */
  const waitForGone = async () => {
    const deadline = Date.now() + 4000;
    while (Date.now() < deadline) {
      const gone = await run(
        `!document.querySelector(".vault-notice") && !document.querySelector(".vault-stale-banner")`,
      );
      if (gone) {
        await sleep(120);
        return true;
      }
      await sleep(100);
    }
    return false;
  };

  let report;
  const timeout = setTimeout(() => {
    // A watchdog that exits silently leaves the suite asserting "the driver
    // wrote no report artifact", which hides what actually hung.
    const timedOut = {
      url,
      ranAt: new Date().toISOString(),
      rendererErrors,
      failures: [...failures, "the rig timed out after 180s"],
      pass: false,
    };
    fs.writeFileSync(
      path.join(artifactsDir, "vault-notice.json"),
      `${JSON.stringify(timedOut, null, 2)}\n`,
    );
    console.error("vault-notice: timed out after 180s");
    app.exit(1);
  }, 180_000);

  try {
    await win.loadURL(url);
    await waitForHarness();

    // Fixed content size so every number is comparable run to run.
    win.setContentSize(DEFAULT_SIZE.width, DEFAULT_SIZE.height);
    await sleep(250);
    win.showInactive();
    await sleep(220);

    const before = await sample();

    // 1 — nothing is raised before the signal: this rig measures the notice,
    // not a permanent row.
    check(
      "no notice before the vault changes",
      before.notice === null && before.strip === null,
      `found ${JSON.stringify({ notice: before.notice?.className, strip: before.strip?.className })}`,
    );
    check(
      "the shell starts at the window's top edge",
      before.titlebar?.top === 0 &&
        before.titlebar?.height === before.tokens.titlebarHeight,
      `titlebar ${JSON.stringify(before.titlebar)} vs height ${before.tokens.titlebarHeight}px`,
    );

    const raised = await raiseNotice();

    // 2 — one notice, and it is the raiseable one. The old strip may not come
    // back beside it.
    check(
      "the notice renders",
      raised.notice !== null,
      `no .vault-notice in the window (text was "${raised.strip?.text ?? ""}")`,
    );
    check(
      "the old full-width strip is gone",
      raised.strip === null,
      `a .vault-stale-banner is still rendered: "${raised.strip?.text ?? ""}"`,
    );
    check(
      "exactly one notice is on screen",
      Number(raised.notice !== null) + Number(raised.strip !== null) === 1,
      `notice=${raised.notice !== null} strip=${raised.strip !== null}`,
    );

    const notice = raised.notice?.box;
    const titlebar = raised.titlebar;
    const trailing = raised.trailing;

    // 3 — the notice leaves the shell where it was: the titlebar still owns the
    // window's top edge, so nothing was pushed above it.
    check(
      "the notice does not sit above the shell",
      raised.titlebar?.top === 0 && (notice?.top ?? 0) > 0,
      `titlebar top ${raised.titlebar?.top}px, notice top ${notice?.top}px`,
    );
    check(
      "the notice does not take layout height from the shell",
      raised.page !== null &&
        before.page !== null &&
        raised.page.top === before.page.top &&
        raised.page.width === before.page.width &&
        raised.page.height === before.page.height,
      `page ${JSON.stringify(before.page)} -> ${JSON.stringify(raised.page)}`,
    );

    // 4 — the caption cluster keeps its corner: the notice is not under it.
    check(
      "the notice clears the caption controls",
      notice !== null && titlebar !== null && notice.top >= titlebar.bottom,
      `notice ${JSON.stringify(notice)} vs titlebar ${JSON.stringify(titlebar)}`,
    );
    check(
      "the notice does not overlap the titlebar's trailing cluster",
      !overlaps(notice, trailing),
      `notice ${JSON.stringify(notice)} vs trailing ${JSON.stringify(trailing)}`,
    );

    // 5 — a notice, not a second titlebar: compact and floating.
    check(
      "the notice is a compact floating card, not a strip",
      raised.notice?.position === "fixed" &&
        (notice?.width ?? Infinity) <= raised.viewport.width * 0.75 &&
        (notice?.height ?? Infinity) <= 72,
      `position ${raised.notice?.position}, ${notice?.width}x${notice?.height}px in ${raised.viewport.width}px`,
    );

    // 6 — the surface: the app's elevated panel token, with its hairline.
    check(
      "the notice wears the elevated surface",
      raised.notice?.background === raised.tokens.elevated,
      `notice ${raised.notice?.background} vs --bg-elevated ${raised.tokens.elevated}`,
    );
    check(
      "the notice wears the soft hairline",
      raised.notice?.borderTopColor === raised.tokens.borderSoft,
      `notice border ${raised.notice?.borderTopColor} vs --border-soft ${raised.tokens.borderSoft}`,
    );

    // 7 — the sentence the wiki points at, and the two controls it promises.
    check(
      "the notice keeps the sentence the wiki names",
      (raised.notice?.text ?? "").includes("Files changed on disk"),
      `notice text "${raised.notice?.text ?? ""}"`,
    );
    check(
      "the notice offers Reload",
      raised.action !== null && raised.action.text === "Reload" && !raised.action.disabled,
      `action ${JSON.stringify(raised.action)}`,
    );
    check(
      "the notice offers a dismiss control",
      raised.dismiss !== null && Boolean(raised.dismiss.label),
      `dismiss ${JSON.stringify(raised.dismiss)}`,
    );

    // 8 — the notice stays inside the window and adds no scrollbar.
    check(
      "the notice stays inside the window",
      notice !== null &&
        notice.left >= 0 &&
        notice.right <= raised.viewport.width &&
        notice.top >= 0 &&
        notice.bottom <= raised.viewport.height,
      `notice ${JSON.stringify(notice)} in ${raised.viewport.width}x${raised.viewport.height}`,
    );
    check(
      "the notice adds no horizontal scrollbar",
      raised.overflow.scrollWidth <= raised.overflow.clientWidth,
      `scrollWidth ${raised.overflow.scrollWidth}px, clientWidth ${raised.overflow.clientWidth}px`,
    );

    const shot = await win.webContents.capturePage();
    const file = path.join(artifactsDir, "vault-notice.png");
    fs.writeFileSync(file, shot.toPNG());
    const crop = notice
      ? await win.webContents.capturePage({
          x: Math.max(0, notice.left - 24),
          y: Math.max(0, notice.top - 24),
          width: Math.min(raised.viewport.width, notice.width + 48),
          height: Math.min(raised.viewport.height - notice.top, notice.height + 48),
        })
      : null;
    const cropFile = path.join(artifactsDir, "vault-notice-crop.png");
    if (crop) fs.writeFileSync(cropFile, crop.toPNG());

    // 9 — Reload re-reads. The count moving is what proves it asked main for a
    // fresh snapshot rather than merely hiding the notice.
    const callsBefore = raised.snapshotCalls;
    await run(`(() => {
      const button = document.querySelector(".vault-notice__action");
      if (button) button.click();
      return true;
    })()`);
    await waitForGone();
    const afterReload = await sample();
    check(
      "Reload re-reads the vault",
      afterReload.snapshotCalls === callsBefore + 1,
      `snapshot reads ${callsBefore} -> ${afterReload.snapshotCalls}`,
    );
    check(
      "Reload clears the notice",
      afterReload.notice === null,
      `notice still up: "${afterReload.notice?.text ?? ""}"`,
    );

    // 10 — Dismiss clears it without a reload: a benign change must not cost one.
    const raisedAgain = await raiseNotice();
    const callsBeforeDismiss = raisedAgain.snapshotCalls;
    await run(`(() => {
      const button = document.querySelector(".vault-notice__dismiss");
      if (button) button.click();
      return true;
    })()`);
    await waitForGone();
    const afterDismiss = await sample();
    check(
      "Dismiss clears the notice",
      afterDismiss.notice === null,
      `notice still up: "${afterDismiss.notice?.text ?? ""}"`,
    );
    check(
      "Dismiss does not reload the vault",
      afterDismiss.snapshotCalls === callsBeforeDismiss,
      `snapshot reads ${callsBeforeDismiss} -> ${afterDismiss.snapshotCalls}`,
    );

    // 11 — the narrow window: the notice still fits, still clears the cluster.
    win.setContentSize(NARROW_SIZE.width, NARROW_SIZE.height);
    await sleep(300);
    const narrow = await raiseNotice();
    const narrowNotice = narrow.notice?.box;
    check(
      "the notice fits a narrow window",
      narrowNotice !== null &&
        narrowNotice.left >= 0 &&
        narrowNotice.right <= narrow.viewport.width &&
        narrowNotice.top >= (narrow.titlebar?.bottom ?? 0),
      `notice ${JSON.stringify(narrowNotice)} in ${narrow.viewport.width}px wide`,
    );
    check(
      "the narrow notice adds no horizontal scrollbar",
      narrow.overflow.scrollWidth <= narrow.overflow.clientWidth,
      `scrollWidth ${narrow.overflow.scrollWidth}px, clientWidth ${narrow.overflow.clientWidth}px`,
    );
    const narrowShot = await win.webContents.capturePage();
    const narrowFile = path.join(artifactsDir, "vault-notice-narrow.png");
    fs.writeFileSync(narrowFile, narrowShot.toPNG());

    report = {
      url,
      ranAt: new Date().toISOString(),
      window: { ...DEFAULT_SIZE },
      narrowWindow: { ...NARROW_SIZE },
      before,
      raised,
      narrow,
      screenshots: [file, cropFile, narrowFile].filter(Boolean),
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

  const reportFile = path.join(artifactsDir, "vault-notice.json");
  fs.writeFileSync(reportFile, `${JSON.stringify(report, null, 2)}\n`);

  const box = report.raised?.notice?.box;
  if (box) {
    console.log(
      `notice L/T/R/B ${box.left}/${box.top}/${box.right}/${box.bottom}` +
        ` of ${report.raised.viewport.width}x${report.raised.viewport.height}` +
        `  "${report.raised.notice.text}"`,
    );
  }
  console.log("");
  console.log(`report: ${reportFile}`);
  for (const failure of report.failures ?? []) console.log(`FAIL ${failure}`);
  console.log(report.pass ? "vault notice: PASS" : "vault notice: FAIL");

  app.exit(report.pass ? 0 : 1);
}

app.on("window-all-closed", () => {});

app
  .whenReady()
  .then(main)
  .catch((error) => {
    console.error(`vault-notice: ${error instanceof Error ? error.stack : error}`);
    app.exit(1);
  });
