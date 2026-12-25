/**
 * E2E driver proving the redesigned Daily Journal (Option 2: Calendar + Recents
 * companion), the Library rail section reorg, and the Focus Mode "Full journal"
 * navigation button against the real Electron renderer.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, nativeTheme } from "electron";

app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");

const here = path.dirname(fileURLToPath(import.meta.url));
const artifactsDir = path.join(here, "artifacts");
const url =
  process.env.LIFEQUEST_E2E_URL ??
  "http://127.0.0.1:5173/e2e/daily-note.html?skin=nous&mode=dark";

async function waitFor(fn, timeoutMs = 15_000, stepMs = 80) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const val = await fn();
    if (val) return val;
    await new Promise((r) => setTimeout(r, stepMs));
  }
  return null;
}

async function main() {
  nativeTheme.themeSource = "dark";
  await app.whenReady();

  const win = new BrowserWindow({
    width: 1600,
    height: 920,
    show: false,
    backgroundColor: "#010409",
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
    },
  });

  const consoleErrors = [];
  win.webContents.on("console-message", (_e, level, message) => {
    if (level >= 3) consoleErrors.push(message);
  });

  await win.loadURL(url);
  const ready = await waitFor(() =>
    win.webContents.executeJavaScript("Boolean(window.dailyNoteReady)"),
  );
  if (!ready) throw new Error("Harness never became ready");

  // Seed a couple extra notes (including a previous year) so the companion
  // shows rich dots, recents with excerpts, and multi-year jump pills.
  await win.webContents.executeJavaScript(`(() => {
    const today = window.dailyNoteToday;
    const prevYear = String(Number(today.slice(0, 4)) - 1);
    window.dailyNoteSeed(today, "### Morning focus\\nCleared the quarterly health review and finalized the Daily Journal redesign.");
    window.dailyNoteSeed(prevYear + "-11-18", "Last year's milestone reflection on deep work and health habits.");
  })()`);

  // Reload the current route so dailyNoteList picks up the newly seeded notes.
  await win.webContents.executeJavaScript(`(() => {
    window.dailyNoteGoto("/home");
  })()`);
  await new Promise((r) => setTimeout(r, 150));
  await win.webContents.executeJavaScript(`(() => {
    window.dailyNoteGoto("/documents/daily-journal");
  })()`);

  await waitFor(() => {
    const probe = win.webContents.executeJavaScript(
      `Boolean(
        document.querySelector('.daily-note__compose') &&
        document.querySelector('[data-testid="daily-note-companion"]') &&
        document.querySelectorAll('.daily-note__cal-dot.is-visible').length >= 2
      )`,
    );
    return probe;
  }, 25_000);
  const wideReady = await win.webContents.executeJavaScript(
    `Boolean(document.querySelector('.daily-note__compose') && document.querySelector('[data-testid="daily-note-companion"]'))`,
  );
  if (!wideReady) {
    throw new Error("Daily Journal page never rendered the compose column and companion");
  }
  await new Promise((r) => setTimeout(r, 250));

  // 1. Measure the wide two-column layout & Library rail section.
  const pageSample = await win.webContents.executeJavaScript(`(() => {
    const box = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { left: Math.round(r.left), top: Math.round(r.top), right: Math.round(r.right), bottom: Math.round(r.bottom), width: Math.round(r.width), height: Math.round(r.height) };
    };
    const compose = document.querySelector(".daily-note__compose");
    const companion = document.querySelector('[data-testid="daily-note-companion"]');
    const calMonth = document.querySelector('[data-testid="daily-note-cal-month"]')?.textContent?.trim() ?? null;
    const visibleDots = document.querySelectorAll(".daily-note__cal-dot.is-visible").length;
    const futureDisabled = document.querySelectorAll(".daily-note__cal-cell.is-future:disabled").length;
    const recents = [...document.querySelectorAll(".daily-note__recent-btn")].map((b) => ({
      date: b.closest("[data-date]")?.getAttribute("data-date") ?? null,
      active: b.getAttribute("aria-current") === "true",
      excerpt: b.querySelector(".daily-note__recent-excerpt")?.textContent?.trim() ?? null,
    }));
    const yearPills = [...document.querySelectorAll(".daily-note__year-pill")].map((b) => ({
      year: b.querySelector(".daily-note__year-num")?.textContent?.trim() ?? null,
      count: b.querySelector(".daily-note__year-count")?.textContent?.trim() ?? null,
      active: b.getAttribute("aria-pressed") === "true",
    }));
    const libGroup = document.querySelector('[data-nav-group-row="images"]');
    const libLink = [...document.querySelectorAll(".nav-rail a.nav-rail__link")].find(
      (a) => (a.querySelector(".nav-rail__label")?.textContent?.trim() ?? "") === "Library",
    );
    const libSubpages = [...document.querySelectorAll(".nav-rail [data-subpage]")].map((a) => ({
      id: a.getAttribute("data-subpage"),
      label: a.textContent?.trim() ?? "",
      active: a.classList.contains("nav-rail__link--active"),
    }));
    return {
      composeBox: box(compose),
      companionBox: box(companion),
      calMonth,
      visibleDots,
      futureDisabled,
      recents,
      yearPills,
      libraryFlat: libGroup === null,
      libraryActive: libLink?.classList.contains("nav-rail__link--active") ?? false,
      libSubpages,
    };
  })()`);

  fs.mkdirSync(artifactsDir, { recursive: true });
  const shot = await win.webContents.capturePage();
  fs.writeFileSync(
    path.join(artifactsDir, "daily-journal-companion.png"),
    shot.toPNG(),
  );

  // 2. Click a previous-year pill and confirm the calendar jumps to that year.
  const prevYear = String(
    Number(
      await win.webContents.executeJavaScript("window.dailyNoteToday.slice(0, 4)"),
    ) - 1,
  );
  await win.webContents.executeJavaScript(
    `document.querySelector('[data-testid="daily-note-year-${prevYear}"]')?.click()`,
  );
  await new Promise((r) => setTimeout(r, 120));
  const afterYearJump = await win.webContents.executeJavaScript(
    `document.querySelector('[data-testid="daily-note-cal-month"]')?.textContent?.trim() ?? null`,
  );

  // 3. Narrow window: the calendar companion turns into a horizontal strip
  //    ABOVE the writing sheet (calendar left, recents right, years below).
  await win.webContents.executeJavaScript(`window.dailyNoteGoto("/home")`);
  await new Promise((r) => setTimeout(r, 120));
  await win.webContents.executeJavaScript(`window.dailyNoteGoto("/documents/daily-journal")`);
  await waitFor(() =>
    win.webContents.executeJavaScript(
      `Boolean(document.querySelector('[data-testid="daily-note-companion"]'))`,
    ),
  );
  // At 1420 the shell's rail and chat dock leave the page ~700px wide: below
  // the two-column 56rem threshold and above the 38rem stacking threshold, so
  // this is the sideways strip itself.
  win.setSize(1420, 900);
  await new Promise((r) => setTimeout(r, 350));
  const narrowSample = await win.webContents.executeJavaScript(`(() => {
    const box = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { left: Math.round(r.left), top: Math.round(r.top), right: Math.round(r.right), bottom: Math.round(r.bottom), width: Math.round(r.width), height: Math.round(r.height) };
    };
    const page = document.querySelector(".daily-note");
    const compose = document.querySelector(".daily-note__compose");
    const companion = document.querySelector('[data-testid="daily-note-companion"]');
    const cal = document.querySelector(".daily-note__cal");
    const recents = document.querySelector(".daily-note__recents");
    const years = document.querySelector(".daily-note__years");
    const list = document.querySelector(".daily-note__recent-list");
    return {
      windowWidth: window.innerWidth,
      pageWidth: page ? Math.round(page.getBoundingClientRect().width) : null,
      composeBox: box(compose),
      companionBox: box(companion),
      calBox: box(cal),
      recentsBox: box(recents),
      yearsBox: box(years),
      recentListDirection: list ? getComputedStyle(list).flexDirection : null,
      recentListScrollable: list ? list.scrollWidth > list.clientWidth : null,
    };
  })()`);
  const narrowShot = await win.webContents.capturePage();
  fs.writeFileSync(
    path.join(artifactsDir, "daily-journal-companion-narrow.png"),
    narrowShot.toPNG(),
  );
  win.setSize(1600, 920);
  await new Promise((r) => setTimeout(r, 300));

  // 4. Test Focus Mode "Full journal" navigation button from QuickJournalSheet (/notes/focus over /home).
  await win.webContents.executeJavaScript(`window.dailyNoteGoto("/home")`);
  await new Promise((r) => setTimeout(r, 150));
  await win.webContents.executeJavaScript(`window.dailyNoteGoto("/notes/focus")`);
  const focusBtnReady = await waitFor(() =>
    win.webContents.executeJavaScript(
      `Boolean(document.querySelector('[data-testid="focus-overlay-open-journal"]'))`,
    ),
  );
  let pathAfterOpenJournal = null;
  if (focusBtnReady) {
    await win.webContents.executeJavaScript(
      `document.querySelector('[data-testid="focus-overlay-open-journal"]')?.click()`,
    );
    await waitFor(() =>
      win.webContents.executeJavaScript(
        `window.dailyNotePath === "/documents/daily-journal"`,
      ),
    );
    pathAfterOpenJournal = await win.webContents.executeJavaScript(
      `window.dailyNotePath`,
    );
  }

  const unexpectedCalls = await win.webContents.executeJavaScript(
    `window.dailyNoteUnexpectedCalls ?? []`,
  );

  const report = {
    pageSample,
    narrowSample,
    prevYear,
    afterYearJump,
    focusBtnReady: Boolean(focusBtnReady),
    pathAfterOpenJournal,
    unexpectedCalls,
    consoleErrors,
  };
  fs.writeFileSync(
    path.join(artifactsDir, "daily-journal-companion.json"),
    JSON.stringify(report, null, 2),
  );

  await win.close();
  app.quit();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
