/**
 * Drives the settings-domains harness in a real Electron window and turns the
 * measurements into `e2e/artifacts/settings-domains.{json,png}`.
 *
 * Run with the dev server up (`npm run dev`):
 *
 *   node e2e/settings-domains.electron.mjs
 *
 * Exit code 0 = every invariant held. The JSON report is the repeatable
 * artifact: same command, same numbers, no eyeballing the app required.
 *
 * NOT covered here: whether the write itself lands in the vault. The rig answers
 * from a stubbed bridge, so it asserts the question, its geometry, and which call
 * the answer carries — the vault side of `domainArchive`/`domainDelete` is not
 * in this window.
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
  process.env.LIFEQUEST_E2E_URL ?? "http://127.0.0.1:5173/e2e/settings-domains.html";
const DEFAULT_SIZE = { width: 1280, height: 900 };

/** The live area the rig archives, the archived one it deletes, and the one it unlocks. */
const LIVE_SLUG = "health";
const ARCHIVED_SLUG = "career-old";
const ARCHIVED_NAME = "Career (old)";
const LOCKED_SLUG = "mind";
const LOCKED_NAME = "Mind";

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
  const text = (el) => ((el && el.textContent) || "").trim();
  const card = document.querySelector(".confirm-dialog");
  const backdrop = document.querySelector(".confirm-dialog-backdrop");
  const sheet = document.querySelector(".shell__content");
  const sheetBox = box(sheet);
  const dialogBox = box(card);
  const confirmBtn = dialogBox ? card.querySelector(".confirm-dialog__confirm") : null;
  const cancelBtn = dialogBox ? card.querySelector(".confirm-dialog__cancel") : null;
  const calls = window.domainCalls || { archive: [], remove: [], unlock: [], create: [] };
  const createButton = Array.from(
    document.querySelectorAll(".domains-manager__header button")
  ).find((b) => (b.textContent || "").trim() === "Create area");
  const createCard = document.querySelector(".create-area-dialog");
  const createBox = box(createCard);
  const createInput = createCard ? createCard.querySelector("input") : null;

  return {
    viewport: { width: window.innerWidth, height: window.innerHeight },
    title: text(document.querySelector(".settings-panel__title")),
    subtitle: text(document.querySelector(".settings-panel__subtitle")),
    sectionTitles: Array.from(
      document.querySelectorAll(".domains-manager__section-title")
    ).map(text),
    cards: Array.from(document.querySelectorAll(".domain-card")).map((el) =>
      text(el.querySelector(".domain-card__name"))
    ),
    locked: Array.from(document.querySelectorAll(".locked-areas__item")).map((el) => ({
      name: text(el.querySelector(".locked-areas__name")),
      slug: text(el.querySelector(".locked-areas__slug")),
    })),
    archived: Array.from(document.querySelectorAll(".archived-list__item")).map(text),
    createButton: Boolean(createButton),
    createButtonBox: box(createButton),
    firstSectionTop: box(document.querySelector(".domains-manager__section-title"))?.top ?? null,
    createDialog: createBox
      ? {
          title: text(createCard.querySelector(".create-area-dialog__title")),
          placeholder: createInput ? createInput.getAttribute("placeholder") : null,
          box: createBox,
          offsetFromWindowX: Math.round(createBox.left + createBox.width / 2 - window.innerWidth / 2),
          offsetFromWindowY: Math.round(createBox.top + createBox.height / 2 - window.innerHeight / 2),
        }
      : null,
    createCalls: [...calls.create],
    sheet: sheetBox,
    archiveCalls: [...calls.archive],
    deleteCalls: [...calls.remove],
    unlockCalls: [...calls.unlock],
    dialog: dialogBox
      ? {
          title: text(card.querySelector(".confirm-dialog__title")),
          message: text(card.querySelector(".confirm-dialog__message")),
          confirmLabel: text(confirmBtn),
          confirmClass: confirmBtn ? confirmBtn.className : null,
          cancelClass: cancelBtn ? cancelBtn.className : null,
          confirmColor: confirmBtn ? getComputedStyle(confirmBtn).color : null,
          cancelColor: cancelBtn ? getComputedStyle(cancelBtn).color : null,
          box: dialogBox,
          backdrop: box(backdrop),
          backdropBackground: backdrop ? getComputedStyle(backdrop).backgroundColor : null,
          // Card centre minus the window's centre: the contract is ~0. Minus the
          // sheet's centre: what it must not be.
          offsetFromWindowX: Math.round(dialogBox.left + dialogBox.width / 2 - window.innerWidth / 2),
          offsetFromWindowY: Math.round(dialogBox.top + dialogBox.height / 2 - window.innerHeight / 2),
          offsetFromSheetX:
            sheetBox === null
              ? null
              : Math.round(
                  dialogBox.left + dialogBox.width / 2 - (sheetBox.left + sheetBox.width / 2)
                ),
          clippedBySheet:
            sheetBox === null
              ? null
              : dialogBox.top < sheetBox.top - 1 ||
                dialogBox.bottom > sheetBox.bottom + 1 ||
                dialogBox.left < sheetBox.left - 1 ||
                dialogBox.right > sheetBox.right + 1
        }
      : null
  };
})()`;

const failures = [];
const check = (name, ok, detail) => {
  if (!ok) failures.push(`${name}: ${detail}`);
};

const last = (list) => (list.length ? list[list.length - 1] : null);

/** Largest per-channel gap between two computed colours; NaN when unparseable. */
function channels(color) {
  const raw = ((color ?? "").match(/[\d.]+/g) ?? []).map(Number);
  return raw.length === 3 && raw.every((value) => value <= 1.0001)
    ? raw.map((value) => value * 255)
    : raw;
}
function channelDelta(a, b) {
  const x = channels(a);
  const y = channels(b);
  if (x.length < 3 || y.length < 3) return Number.NaN;
  return Math.max(...x.map((value, index) => Math.abs(value - y[index])));
}

/** Alpha of a computed colour: 1 when it carries none. */
function alphaOf(color) {
  const raw = ((color ?? "").match(/[\d.]+/g) ?? []).map(Number);
  return raw.length >= 4 ? raw[3] : 1;
}

async function main() {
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

  const sample = async () => {
    const value = await run(SAMPLE);
    if (!value) throw new Error("harness returned no sample");
    return value;
  };

  const settle = async (ms = 260) => {
    await new Promise((resolve) => setTimeout(resolve, ms));
    return sample();
  };

  const screenshots = [];
  const shot = async (name) => {
    const image = await win.webContents.capturePage();
    const file = path.join(artifactsDir, `settings-domains-${name}.png`);
    fs.mkdirSync(artifactsDir, { recursive: true });
    fs.writeFileSync(file, image.toPNG());
    return path.basename(file);
  };

  /** Click the control whose own label is `label`, inside `scope`. */
  const clickButton = (scope, label) =>
    run(`(() => {
      const el = Array.from(document.querySelectorAll(${JSON.stringify(scope)})).find(
        (b) => ((b.textContent || "").trim() === ${JSON.stringify(label)})
      );
      if (!el) return false;
      el.click();
      return true;
    })()`);

  /**
   * The create popup's form submit — the same path Enter takes when the caret is
   * in its field. React owns the input's value, so write through the native
   * setter and fire a real `input` event before submitting.
   */
  const submitCreate = (value) => run(`(async () => {
    const input = document.querySelector(".create-area-dialog input");
    if (!input) return false;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    setter.call(input, ${JSON.stringify(value)});
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 60));
    input.closest("form").requestSubmit();
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))));
    return true;
  })()`);

  /** One of the dock's own confirm dialog's answers. */
  const clickDialog = (which) =>
    run(`(async () => {
      const el = document.querySelector(".confirm-dialog__${which}");
      if (!el) return false;
      el.click();
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))));
      return true;
    })()`);

  let report = {
    url,
    ranAt: new Date().toISOString(),
    window: { ...DEFAULT_SIZE },
    fixture: {
      live: LIVE_SLUG,
      archived: ARCHIVED_SLUG,
      locked: LOCKED_SLUG,
    },
    states: {},
    screenshots,
    failures,
    pass: false,
  };

  try {
    await win.loadURL(url);
    await run("window.settingsDomainsHarnessReady.then(() => true)");

    win.setContentSize(DEFAULT_SIZE.width, DEFAULT_SIZE.height);
    await new Promise((resolve) => setTimeout(resolve, 250));

    // 1 — the page painted, the sheet is a real sheet, and nothing is asked yet.
    const landing = await settle();
    check(
      "the settings page is Settings → Areas",
      landing.title === "Areas" &&
        /Life shows everything/.test(landing.subtitle ?? ""),
      `title "${landing.title}", subtitle "${landing.subtitle}"`,
    );
    check(
      "the three area sections are in contract order",
      JSON.stringify(landing.sectionTitles) ===
        JSON.stringify(["Unlock another area", "Your areas", "Archived"]),
      `sections ${JSON.stringify(landing.sectionTitles)}`,
    );
    check(
      "the settings page painted both lists",
      landing.cards.length === 2 && landing.archived.length === 1,
      `cards ${JSON.stringify(landing.cards)}, archived ${JSON.stringify(landing.archived)}`,
    );
    check(
      "the locked seeded areas are offered to unlock, and no locked area is a card",
      JSON.stringify(landing.locked) ===
        JSON.stringify([
          { name: "Mind", slug: LOCKED_SLUG },
          { name: "Finance", slug: "financial" },
        ]) && landing.cards.every((name) => !["Mind", "Finance"].includes(name)),
      `locked ${JSON.stringify(landing.locked)}, cards ${JSON.stringify(landing.cards)}`,
    );
    check(
      "the base Life area is never a card, a locked row, or an archived row",
      !landing.cards.includes("Life") &&
        !landing.locked.some((row) => row.name === "Life") &&
        !landing.archived.some((row) => row.includes("Life")),
      `cards ${JSON.stringify(landing.cards)}, locked ${JSON.stringify(landing.locked)}, archived ${JSON.stringify(landing.archived)}`,
    );
    check(
      "the create control is a button at the top of the page",
      landing.createButton === true &&
        landing.firstSectionTop !== null &&
        landing.createButtonBox.bottom <= landing.firstSectionTop,
      `button ${JSON.stringify(landing.createButtonBox)}, first section top ${landing.firstSectionTop}`,
    );
    check(
      "the sheet is the window's own content pane, not the window",
      (landing.sheet?.width ?? 0) > 0 && (landing.sheet?.width ?? 0) < landing.viewport.width,
      `sheet ${JSON.stringify(landing.sheet)} in a ${landing.viewport.width}px window`,
    );
    check(
      "nothing is asked, and nothing is written, before a click",
      landing.dialog === null &&
        landing.archiveCalls.length === 0 &&
        landing.deleteCalls.length === 0 &&
        landing.unlockCalls.length === 0 &&
        landing.createCalls.length === 0 &&
        landing.createDialog === null,
      `dialog ${JSON.stringify(landing.dialog)}, calls ${JSON.stringify(landing.archiveCalls)}/${JSON.stringify(landing.unlockCalls)}/${JSON.stringify(landing.createCalls)}`,
    );

    // 1b — Create starts at the top: the button opens a small name popup, and
    // Enter in its field is the submit that reaches the bridge.
    const createClicked = await clickButton(".domains-manager__header button", "Create area");
    const createOpened = await settle();
    check("clicked the top Create area button", createClicked, "no Create area button at the top");
    check(
      "the popup asks for a name and is centred in the window",
      createOpened.createDialog !== null &&
        createOpened.createDialog.title === "Create area" &&
        createOpened.createDialog.placeholder === "e.g. Woodworking" &&
        Math.abs(createOpened.createDialog.offsetFromWindowX ?? 999) <= 2 &&
        Math.abs(createOpened.createDialog.offsetFromWindowY ?? 999) <= 2,
      `dialog ${JSON.stringify(createOpened.createDialog)}`,
    );
    check(
      "opening the popup writes nothing",
      createOpened.createCalls.length === 0,
      `create ${JSON.stringify(createOpened.createCalls)}`,
    );
    // A hidden window paints a frame behind the DOM: give the portal a beat to
    // reach the surface capturePage reads before taking the picture.
    await new Promise((resolve) => setTimeout(resolve, 400));
    screenshots.push(await shot("create-popup"));

    const entered = await submitCreate("Woodworking");
    const created = await settle();
    check("entered a name in the popup", entered, "no name field in the popup");
    check(
      "Enter carried the name to domainCreate and closed the popup",
      JSON.stringify(created.createCalls) === JSON.stringify(["Woodworking"]) &&
        created.createDialog === null,
      `calls ${JSON.stringify(created.createCalls)}, dialog ${JSON.stringify(created.createDialog)}`,
    );
    check(
      "the new area appears under Your areas",
      created.cards.includes("Woodworking"),
      `cards ${JSON.stringify(created.cards)}`,
    );
    screenshots.push(await shot("after-create"));

    // 2 — Archive is the soft write: it asks, plainly, and writes nothing yet.
    const archiveClicked = await clickButton(".domain-card__actions button", "Archive");
    const asked = await settle();
    check("clicked Archive on a live domain", archiveClicked, "no Archive control in the card");
    check(
      "the archive asked before it wrote",
      asked.dialog !== null && asked.archiveCalls.length === 0,
      `dialog ${JSON.stringify(asked.dialog)}, calls ${JSON.stringify(asked.archiveCalls)}`,
    );
    check(
      "the question is named for the write it guards",
      asked.dialog?.title === "Archive area" &&
        asked.dialog?.confirmLabel === "Archive area",
      `title "${asked.dialog?.title}", confirm "${asked.dialog?.confirmLabel}"`,
    );
    check(
      "the archive question says what archive does, in area words",
      asked.dialog?.message ===
        "The area leaves the active switcher list. Its folder and everything in it stay in the vault.",
      `message "${asked.dialog?.message}"`,
    );
    check(
      "the card is centred in the window",
      Math.abs(asked.dialog?.offsetFromWindowX ?? 999) <= 2 &&
        Math.abs(asked.dialog?.offsetFromWindowY ?? 999) <= 2,
      `card centre is ${asked.dialog?.offsetFromWindowX}px across and ${asked.dialog?.offsetFromWindowY}px down from the window's centre`,
    );
    check(
      "and it is not centred on the sheet it was asked from",
      Math.abs(asked.dialog?.offsetFromWindowX ?? 999) <
        Math.abs(asked.dialog?.offsetFromSheetX ?? 0),
      `card centre is ${asked.dialog?.offsetFromSheetX}px from the sheet's and ${asked.dialog?.offsetFromWindowX}px from the window's`,
    );
    check(
      "the scroller does not clip it",
      asked.dialog?.clippedBySheet === false,
      `clipped ${asked.dialog?.clippedBySheet}: card ${JSON.stringify(asked.dialog?.box)} against sheet ${JSON.stringify(asked.sheet)}`,
    );
    check(
      "the scrim covers the window and paints",
      (asked.dialog?.backdrop?.width ?? 0) >= asked.viewport.width - 1 &&
        (asked.dialog?.backdrop?.height ?? 0) >= asked.viewport.height - 1 &&
        alphaOf(asked.dialog?.backdropBackground) > 0.1,
      `backdrop ${JSON.stringify(asked.dialog?.backdrop)} fill ${asked.dialog?.backdropBackground}`,
    );
    check(
      "the soft write wears no danger",
      (asked.dialog?.confirmClass ?? "").includes("btn-primary") &&
        !(asked.dialog?.confirmClass ?? "").includes("btn-danger"),
      `confirm control wears "${asked.dialog?.confirmClass}"`,
    );
    screenshots.push(await shot("archive-confirm"));

    // 3 — Cancelling writes nothing at all.
    const cancelled = await clickDialog("cancel");
    const declined = await settle();
    check("clicked Cancel in the confirm dialog", cancelled, "no Cancel control in the dialog");
    check(
      "a cancelled archive wrote nothing",
      declined.dialog === null &&
        declined.archiveCalls.length === 0 &&
        declined.deleteCalls.length === 0,
      `dialog ${JSON.stringify(declined.dialog)}, calls ${JSON.stringify(declined.archiveCalls)}/${JSON.stringify(declined.deleteCalls)}`,
    );

    // 4 — The retry: the same click, the answer this time.
    await clickButton(".domain-card__actions button", "Archive");
    await settle();
    const archiveConfirmed = await clickDialog("confirm");
    const archived = await settle();
    check("answered the archive", archiveConfirmed, "no confirm control in the dialog");
    check(
      "the answer carried the slug of the row it was opened on",
      last(archived.archiveCalls) === LIVE_SLUG && archived.deleteCalls.length === 0,
      `archive ${JSON.stringify(archived.archiveCalls)}, delete ${JSON.stringify(archived.deleteCalls)}`,
    );
    check(
      "answering closed the question",
      archived.dialog === null,
      `dialog ${JSON.stringify(archived.dialog)}`,
    );

    // 5 — Delete is the final one, and it is the one that wears the danger.
    const deleteClicked = await clickButton(".archived-list__actions button", "Delete");
    const deleteAsked = await settle();
    check(
      "clicked Delete on an archived domain",
      deleteClicked,
      "no Delete control in the archived row",
    );
    check(
      "the delete asked before it wrote",
      deleteAsked.dialog !== null && deleteAsked.deleteCalls.length === 0,
      `dialog ${JSON.stringify(deleteAsked.dialog)}, calls ${JSON.stringify(deleteAsked.deleteCalls)}`,
    );
    check(
      "the question names the area it will take",
      (deleteAsked.dialog?.message ?? "").includes(ARCHIVED_NAME) &&
        (deleteAsked.dialog?.message ?? "").includes("area") &&
        deleteAsked.dialog?.title === "Delete area" &&
        deleteAsked.dialog?.confirmLabel === "Delete area",
      `title "${deleteAsked.dialog?.title}", message "${deleteAsked.dialog?.message}", confirm "${deleteAsked.dialog?.confirmLabel}"`,
    );
    check(
      "the final write wears the danger",
      (deleteAsked.dialog?.confirmClass ?? "").includes("btn-danger") &&
        channelDelta(deleteAsked.dialog?.confirmColor, deleteAsked.dialog?.cancelColor) > 40,
      `confirm wears "${deleteAsked.dialog?.confirmClass}", colour gap ${channelDelta(
        deleteAsked.dialog?.confirmColor,
        deleteAsked.dialog?.cancelColor,
      )}`,
    );
    check(
      "the delete's card is centred in the window too",
      Math.abs(deleteAsked.dialog?.offsetFromWindowX ?? 999) <= 2 &&
        Math.abs(deleteAsked.dialog?.offsetFromWindowY ?? 999) <= 2,
      `card centre is ${deleteAsked.dialog?.offsetFromWindowX}px across and ${deleteAsked.dialog?.offsetFromWindowY}px down from the window's centre`,
    );
    screenshots.push(await shot("delete-confirm"));

    const deleteConfirmed = await clickDialog("confirm");
    const deleted = await settle();
    check("answered the delete", deleteConfirmed, "no confirm control in the dialog");
    check(
      "the delete carried the archived row's slug, and no archive did",
      deleteConfirmed &&
        last(deleted.deleteCalls) === ARCHIVED_SLUG &&
        deleted.deleteCalls.length === 1 &&
        deleted.archiveCalls.length === 1,
      `delete ${JSON.stringify(deleted.deleteCalls)}, archive ${JSON.stringify(deleted.archiveCalls)}`,
    );
    check(
      "answering the delete closed the question",
      deleted.dialog === null,
      `dialog ${JSON.stringify(deleted.dialog)}`,
    );

    // 6 — Unlock is a reveal, not an activation: the locked row leaves the
    // "Unlock another area" list and its area appears under "Your areas".
    const unlockClicked = await clickButton(".locked-areas__item button", "Unlock");
    const unlocked = await settle();
    check(
      "clicked Unlock on a locked area",
      unlockClicked,
      "no Unlock control in the locked row",
    );
    check(
      "the unlock carried the slug of the row it was clicked on",
      JSON.stringify(unlocked.unlockCalls) === JSON.stringify([LOCKED_SLUG]),
      `unlock ${JSON.stringify(unlocked.unlockCalls)}`,
    );
    check(
      "unlocking moved the area from the locked list to Your areas",
      JSON.stringify(unlocked.locked) ===
        JSON.stringify([{ name: "Finance", slug: "financial" }]) &&
        unlocked.cards.includes(LOCKED_NAME),
      `locked ${JSON.stringify(unlocked.locked)}, cards ${JSON.stringify(unlocked.cards)}`,
    );
    check(
      "unlocking asked nothing and wrote nothing else",
      unlocked.dialog === null &&
        unlocked.archiveCalls.length === 1 &&
        unlocked.deleteCalls.length === 1,
      `dialog ${JSON.stringify(unlocked.dialog)}, calls ${JSON.stringify(unlocked.archiveCalls)}/${JSON.stringify(unlocked.deleteCalls)}`,
    );
    screenshots.push(await shot("after-unlock"));

    report.states = {
      landing,
      createOpened,
      created,
      asked,
      declined,
      archived,
      deleteAsked,
      deleted,
      unlocked,
    };
    report.pass = failures.length === 0;
  } catch (error) {
    report.failures = [
      ...failures,
      `threw: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`,
    ];
    report.pass = false;
  }

  const reportFile = path.join(artifactsDir, "settings-domains.json");
  fs.mkdirSync(artifactsDir, { recursive: true });
  fs.writeFileSync(reportFile, `${JSON.stringify(report, null, 2)}\n`);

  const states = report.states;
  if (states.asked) {
    const table = [["state", "dialog", "card centre", "sheet centre", "archive calls", "delete calls", "create calls"]];
    for (const [name, state] of [
      ["landing", states.landing],
      ["create popup", states.createOpened],
      ["area created", states.created],
      ["archive asked", states.asked],
      ["archive cancelled", states.declined],
      ["archive answered", states.archived],
      ["delete asked", states.deleteAsked],
      ["delete answered", states.deleted],
      ["area unlocked", states.unlocked],
    ]) {
      table.push([
        name,
        state?.dialog ? state.dialog.title : "—",
        state?.dialog
          ? `${state.dialog.offsetFromWindowX},${state.dialog.offsetFromWindowY}`
          : "—",
        state?.dialog ? String(state.dialog.offsetFromSheetX) : "—",
        JSON.stringify(state?.archiveCalls ?? []),
        JSON.stringify(state?.deleteCalls ?? []),
        JSON.stringify(state?.createCalls ?? []),
      ]);
    }
    const widths = table[0].map((_, i) => Math.max(...table.map((row) => row[i].length)));
    for (const row of table) {
      console.log(row.map((cell, i) => cell.padEnd(widths[i])).join("  "));
    }
    console.log("");
  }

  console.log(`report: ${reportFile}`);
  for (const failure of report.failures) console.log(`FAIL ${failure}`);
  console.log(report.pass ? "settings domains: PASS" : "settings domains: FAIL");

  app.exit(report.pass ? 0 : 1);
}

app.on("window-all-closed", () => {});

app
  .whenReady()
  .then(main)
  .catch((error) => {
    console.error(`settings-domains: ${error instanceof Error ? error.stack : error}`);
    app.exit(1);
  });
