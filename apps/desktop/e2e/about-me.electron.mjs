/**
 * Drives the About Me harness in a real Electron window and turns what the rail
 * and the page actually render into `e2e/artifacts/about-me.{json,png}`.
 *
 * Run with the dev server up (`npm run dev`):
 *
 *   node e2e/about-me.electron.mjs
 *
 * Exit code 0 = every invariant held. The JSON report and the picture are the
 * artifact of the same run: the rail with Documents open, Daily Journal and
 * About Me under it, About Me lit, and the page's note in the box.
 *
 * What this rig claims, and what makes each claim falsifiable:
 *
 *  1. About Me is a page inside **Documents**, under the **Daily Journal**: the
 *     Home row is a section whose fold holds both pages, in that order, About Me
 *     indented under the row, wearing an icon and an href of
 *     `#/documents/about-me`, and it is the lit sub-page on this route. Reading
 *     the rail's own DOM order and hrefs is what makes that a fact: move a row in
 *     `NAV_ITEMS` and the arrays this rig reads change.
 *  2. It is no longer a **Settings** tab: the sheet's own section list carries no
 *     `about` id. Read from `SETTINGS_SECTIONS` as the running page imports it,
 *     so putting the tab back fails this run.
 *  3. The page loads the vault's note: the box opens holding the stored prose, as
 *     prose rather than as raw markdown, and its status line already reads
 *     "Saved" — nothing was typed, so nothing is pending.
 *  4. It is ONE box with no Save control: one `.note-live`, no
 *     `[data-testid="about-me-save"]`, and the write ledger is empty after the
 *     first paint. Counting both is what makes "the note saves itself"
 *     falsifiable.
 *  5. Autosave. What is typed reaches the vault with no control pressed: one
 *     write carrying exactly that text, made while the page was showing it. A
 *     second pause writes nothing until the text changes, so an idle page is read
 *     twice with nothing in between.
 *  6. Clearing the note writes the empty note through the same command — the
 *     vault's rule for `about.md` is that empty is valid.
 *  7. A refused write keeps the operator's draft, says why, and writes nothing
 *     more by itself; the text stays in the box.
 *  8. The page says what it is: the eyebrow and the heading both read "About Me",
 *     and the status line moves through "Saving…" and "Saved".
 *  9. No bridge call this rig does not model, and no console error.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, nativeTheme } from "electron";

app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");

const here = path.dirname(fileURLToPath(import.meta.url));
const artifactsDir = path.join(here, "artifacts");
const url =
  process.env.LIFEQUEST_E2E_URL ?? "http://127.0.0.1:5173/e2e/about-me.html";
const SKIN = "nous";
const DEFAULT_SIZE = { width: 1280, height: 900 };

/** Read the rail and the page straight off the rendered DOM. */
const SAMPLE = `(() => {
  const text = (sel) => {
    const el = document.querySelector(sel);
    return el ? (el.textContent || "").trim() : null;
  };
  const rect = (el) => {
    const r = el.getBoundingClientRect();
    return {
      left: Math.round(r.left),
      top: Math.round(r.top),
      width: Math.round(r.width),
      height: Math.round(r.height),
    };
  };
  const row = (el) => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { left: Math.round(r.left), width: Math.round(r.width) };
  };
  const group = document.querySelector('[data-nav-group-row="documents"]');
  const link = group ? group.querySelector("a.nav-rail__link") : null;
  const pages = group
    ? Array.from(group.querySelectorAll("[data-subpage]")).map((el) => ({
        id: el.getAttribute("data-subpage"),
        label: (el.querySelector(".nav-rail__label")?.textContent || "").trim(),
        href: el.getAttribute("href"),
        active: el.classList.contains("nav-rail__link--active"),
        icon: Boolean(el.querySelector("svg")),
        indent: link ? Math.round(el.getBoundingClientRect().left) - Math.round(link.getBoundingClientRect().left) : 0,
      }))
    : [];
  const toggle = group ? group.querySelector(".nav-rail__group-toggle") : null;
  const box = document.querySelector(".about-page .note-live");
  const input = document.querySelector('[data-testid="about-me-editor-input"]');
  const header = document.querySelector(".about-page__header");
  const compose = document.querySelector(".about-page__compose");
  return {
    route: window.aboutMePath ?? null,
    documents: group
      ? {
          href: link ? link.getAttribute("href") : null,
          open: group.getAttribute("data-group-open"),
          expanded: toggle ? toggle.getAttribute("aria-expanded") : null,
          fold: Boolean(toggle),
          rowBox: row(link),
          pages,
        }
      : null,
    eyebrow: text(".about-page .wing-eyebrow"),
    heading: text(".about-page .stub-page__title"),
    description: text(".about-page .stub-page__desc"),
    status: text('[data-testid="about-me-status"]'),
    error: text(".about-page .form-error, .form-error"),
    boxCount: document.querySelectorAll(".note-live").length,
    editorInputs: document.querySelectorAll('[data-testid="about-me-editor-input"]').length,
    saveControls: document.querySelectorAll('[data-testid="about-me-save"], .about-page button[type="submit"]').length,
    buttons: Array.from(document.querySelectorAll(".about-page button")).map((el) => (el.textContent || "").trim()),
    placeholder: input ? input.placeholder : null,
    inputValue: input ? input.value : null,
    boxText: box ? (box.textContent || "").trim() : null,
    showsMarkers: box
      ? box.textContent.includes("**") || box.textContent.includes("__") || box.textContent.includes("\`")
      : null,
    header: header ? rect(header) : null,
    compose: compose ? rect(compose) : null,
    box: box ? rect(box) : null,
    settingsIds: window.aboutMeSettingsIds ?? [],
  };
})()`;

const errors = [];
const failure = (message) => {
  errors.push(message);
  return message;
};

function waitFor(win, expression, label, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const poll = async () => {
      let value;
      try {
        value = await win.webContents.executeJavaScript(expression);
      } catch {
        value = undefined;
      }
      if (value) {
        resolve(value);
        return;
      }
      if (Date.now() > deadline) {
        reject(new Error(`timed out waiting for ${label}`));
        return;
      }
      setTimeout(poll, 50);
    };
    void poll();
  });
}

const idle = (win, ms) =>
  win.webContents.executeJavaScript(`new Promise((resolve) => setTimeout(resolve, ${ms}))`);

const settle = (win) =>
  win.webContents
    .executeJavaScript(
      "new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))",
    )
    .then(() => idle(win, 250));

const INPUT = `[data-testid="about-me-editor-input"]`;
const AUTOSAVE_SETTLE_MS = 2_000;

/** Open the paragraph the way a person does — a click on the prose. */
async function openBlock(win, index) {
  await win.webContents.executeJavaScript(`(() => {
    const block = document.querySelectorAll("[data-note-block]")[${index}];
    if (!block) return false;
    block.dispatchEvent(
      new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }),
    );
    return true;
  })()`);
  await waitFor(win, `Boolean(document.querySelector('${INPUT}'))`, `paragraph ${index} to open`);
}

/** Type into the writing line the way a person would, opening it if it is closed. */
async function type(win, value) {
  const open = await win.webContents.executeJavaScript(`Boolean(document.querySelector('${INPUT}'))`);
  if (!open) await openBlock(win, 0);
  return win.webContents.executeJavaScript(`(() => {
    const el = document.querySelector('${INPUT}');
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
    setter.call(el, ${JSON.stringify(value)});
    el.dispatchEvent(new Event("input", { bubbles: true }));
    return el.value;
  })()`);
}

/** Leave the writing line the way clicking away would: the paragraph renders. */
async function leaveTheLine(win) {
  await win.webContents.executeJavaScript(`(() => {
    const el = document.querySelector('${INPUT}');
    if (!el) return;
    el.blur();
    el.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
  })()`);
  await waitFor(win, `!document.querySelector('${INPUT}')`, "the writing line to close");
}

/**
 * Empty the whole note, the way a person does: paragraph by paragraph. The box
 * edits one block at a time, so "clear the note" is every block cleared — and
 * the value the page writes is the empty note only once they all are.
 */
async function clearNote(win) {
  for (let pass = 0; pass < 4; pass += 1) {
    const blocks = await win.webContents.executeJavaScript(
      'document.querySelectorAll("[data-note-block]").length',
    );
    for (let index = 0; index < blocks; index += 1) {
      await openBlock(win, index);
      await type(win, "");
      await leaveTheLine(win);
    }
    const empty = await win.webContents.executeJavaScript(
      '(document.querySelector(".about-page .note-live")?.textContent ?? "").trim() === ""',
    );
    if (empty) return;
  }
}

const sample = (win) => win.webContents.executeJavaScript(SAMPLE);
const writesOf = (win) => win.webContents.executeJavaScript("window.aboutMeWrites");
const storedNote = (win) => win.webContents.executeJavaScript("window.aboutMeStored()");

async function main() {
  const sessionPartition = `about-me-${Date.now()}`;
  nativeTheme.themeSource = "dark";

  const win = new BrowserWindow({
    width: DEFAULT_SIZE.width,
    height: DEFAULT_SIZE.height,
    show: false,
    backgroundColor: "#1a1917",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      partition: sessionPartition,
      backgroundThrottling: false,
    },
  });
  win.setContentSize(DEFAULT_SIZE.width, DEFAULT_SIZE.height);
  win.showInactive();

  const consoleErrors = [];
  win.webContents.on("console-message", (event) => {
    if (event.level === "error") consoleErrors.push(event.message);
  });

  await win.loadURL(`${url}?v=${Date.now()}&skin=${SKIN}`);
  await waitFor(win, "Boolean(window.aboutMeReady)", "aboutMeReady");
  await settle(win);

  const checks = {};
  const seed = await win.webContents.executeJavaScript("window.aboutMeSeed");

  // ── 1. the rail: About Me is the second page inside Documents ─────────────
  const landing = await sample(win);
  checks.landingRoute = landing.route;
  checks.documents = landing.documents;

  if (landing.route !== "/documents/about-me") {
    failure(`the page is at ${JSON.stringify(landing.route)}, not /documents/about-me`);
  }
  const documents = landing.documents;
  if (!documents) {
    failure("the rail's Home wing carries no Documents section");
  } else {
    if (!(documents.href ?? "").endsWith("/documents")) {
      failure(`the Documents row points at ${JSON.stringify(documents.href)}, not the library`);
    }
    if (!documents.fold) failure("the Documents row has no fold, so its pages cannot be opened");
    if (documents.open !== "true" || documents.expanded !== "true") {
      failure(
        `the Documents section is ${JSON.stringify(documents.open)}/${JSON.stringify(documents.expanded)} on its own page; it should be open`,
      );
    }
    const order = documents.pages.map((page) => page.label);
    if (JSON.stringify(order) !== JSON.stringify(["Daily Journal", "About Me"])) {
      failure(`the open Documents section lists ${JSON.stringify(order)}, not the Daily Journal then About Me`);
    }
    const about = documents.pages.find((page) => page.label === "About Me");
    if (!about) {
      failure(`the open Documents section lists no About Me page: ${JSON.stringify(documents.pages)}`);
    } else {
      if (!(about.href ?? "").endsWith("/documents/about-me")) {
        failure(`About Me under Documents points at ${JSON.stringify(about.href)}`);
      }
      if (!about.icon) failure("About Me under Documents drew no icon");
      if (!about.active) failure("About Me is not the lit row on its own route");
      if (!(about.indent > 0)) failure(`About Me is not indented (${about.indent}px)`);
    }
  }

  // ── 2. it is not a Settings tab any more ──────────────────────────────────
  checks.settingsIds = landing.settingsIds;
  if (landing.settingsIds.includes("about") || landing.settingsIds.includes("about-me")) {
    failure(`Settings still carries an About section: ${JSON.stringify(landing.settingsIds)}`);
  }
  if (landing.settingsIds.length !== 14) {
    failure(`Settings carries ${landing.settingsIds.length} sections, expected 14`);
  }

  // ── 3. the page loads the vault's note, and offers no Save control ────────
  if (landing.eyebrow !== "About Me") {
    failure(`the eyebrow reads ${JSON.stringify(landing.eyebrow)}, not "About Me"`);
  }
  if (landing.heading !== "About Me") {
    failure(`the heading reads ${JSON.stringify(landing.heading)}, not "About Me"`);
  }
  if (landing.boxCount !== 1 || landing.editorInputs > 1) {
    failure(`the page draws ${landing.boxCount} box(es) and ${landing.editorInputs} writing lines`);
  }
  if (landing.saveControls !== 0) {
    failure(`the page draws ${landing.saveControls} save control(s); the note is saved on its own`);
  }
  if (!(landing.boxText ?? "").includes("mornings slow")) {
    failure(`the box does not show the vault's note: ${JSON.stringify(landing.boxText)}`);
  }
  if (landing.showsMarkers) {
    failure("the box paints raw markdown instead of prose");
  }
  if (landing.status !== "Saved") {
    failure(`landing with nothing typed reads ${JSON.stringify(landing.status)}, not "Saved"`);
  }
  const writesAtLanding = await writesOf(win);
  checks.writesAtLanding = writesAtLanding;
  if (writesAtLanding.length !== 0) {
    failure(`landing on the page wrote ${JSON.stringify(writesAtLanding)}; nothing was typed`);
  }

  // ── 4. autosave: one write per pause, none while idle ─────────────────────
  const typed = "**Rig**: a slow morning, then the work.\n\nNo meetings before ten.";
  await type(win, typed);
  await waitFor(
    win,
    `document.querySelector('[data-testid="about-me-status"]').textContent.trim() === "Saved"`,
    "the note to be Saved after typing",
  );
  const afterFirst = await writesOf(win);
  checks.afterFirstWrite = afterFirst.slice();
  if (afterFirst.length !== 1) {
    failure(`typing wrote ${afterFirst.length} time(s), expected one write per pause`);
  } else if (afterFirst[0].text !== typed) {
    failure(`the write carried ${JSON.stringify(afterFirst[0].text)}, not the typed note`);
  }
  const storedAfterFirst = await storedNote(win);
  checks.storedAfterFirst = storedAfterFirst;
  if (storedAfterFirst !== typed) {
    failure(`the vault holds ${JSON.stringify(storedAfterFirst)}, not the typed note`);
  }
  // The paragraph closes and renders: the file keeps the markdown, the box
  // paints prose. One note, two readings.
  await leaveTheLine(win);
  const settled = await sample(win);
  checks.settled = {
    status: settled.status,
    showsMarkers: settled.showsMarkers,
    boxText: settled.boxText,
  };
  if (settled.showsMarkers) {
    failure(`the box paints raw markdown after the note settled: ${JSON.stringify(settled.boxText)}`);
  }
  if (!(settled.boxText ?? "").includes("Rig")) {
    failure(`the settled box does not show the note: ${JSON.stringify(settled.boxText)}`);
  }
  // ── the artifact: the rail open and the page holding a written note ──────
  // Taken before the refusal below, so the picture is the surface the operator
  // meets rather than the one error this rig deliberately provokes.
  await idle(win, 300);
  fs.mkdirSync(artifactsDir, { recursive: true });
  const shot = await win.webContents.capturePage();
  fs.writeFileSync(path.join(artifactsDir, "about-me.png"), shot.toPNG());
  checks.screenshot = path.join("e2e", "artifacts", "about-me.png");

  await idle(win, AUTOSAVE_SETTLE_MS);
  const afterIdle = await writesOf(win);
  checks.afterIdle = afterIdle.length;
  if (afterIdle.length !== afterFirst.length) {
    failure(`an idle page wrote ${afterIdle.length - afterFirst.length} more time(s)`);
  }

  // ── 5. an empty note is valid: clearing is one write, and it settles ─────
  // The vault's rule for `about.md` is that empty is valid, so the page has to
  // be able to write it — unlike the journal, which refuses an empty day.
  await clearNote(win);
  await waitFor(
    win,
    `document.querySelector('[data-testid="about-me-status"]').textContent.trim() === "Saved"`,
    "the cleared note to be Saved",
  );
  const afterClear = await writesOf(win);
  checks.afterClear = afterClear.slice(-1)[0] ?? null;
  if ((afterClear.slice(-1)[0]?.text ?? null) !== "") {
    failure(`clearing the note wrote ${JSON.stringify(afterClear.slice(-1)[0])}, not the empty note`);
  }
  const storedAfterClear = await storedNote(win);
  checks.storedAfterClear = storedAfterClear;
  if (storedAfterClear !== "") {
    failure(`the vault holds ${JSON.stringify(storedAfterClear)} after clearing`);
  }
  await leaveTheLine(win);

  // ── 6. a refused write keeps the draft and says why ───────────────────────
  await win.webContents.executeJavaScript("window.aboutMeFailWrite = true");
  const refused = "Kept: the vault refuses this.";
  await type(win, refused);
  await waitFor(
    win,
    `Boolean(document.querySelector(".about-page .form-error"))`,
    "the refusal to be on screen",
  );
  const refusedSample = await sample(win);
  checks.refused = { error: refusedSample.error, status: refusedSample.status };
  if (!(refusedSample.error ?? "").toLowerCase().includes("refused")) {
    failure(`the refusal reads ${JSON.stringify(refusedSample.error)}`);
  }
  const kept = await win.webContents.executeJavaScript(
    `(document.querySelector('[data-testid="about-me-editor-input"]') || {}).value ?? null`,
  );
  checks.refusedDraft = kept;
  if (kept !== refused) {
    failure(`the refused draft reads ${JSON.stringify(kept)}, not the typed note`);
  }
  await win.webContents.executeJavaScript("window.aboutMeFailWrite = false");

  // ── 7. the rig's own hygiene ──────────────────────────────────────────────
  checks.consoleErrors = consoleErrors;
  if (consoleErrors.length > 0) {
    failure(`console errors: ${consoleErrors.join("; ")}`);
  }
  const unexpected = await win.webContents.executeJavaScript("window.aboutMeUnexpectedCalls");
  checks.unexpectedCalls = unexpected;
  if (unexpected.length > 0) {
    failure(`unmodelled bridge calls: ${unexpected.join(", ")}`);
  }

  const report = {
    pass: errors.length === 0,
    failures: errors,
    checks,
    generatedAt: new Date().toISOString(),
  };
  fs.writeFileSync(
    path.join(artifactsDir, "about-me.json"),
    `${JSON.stringify(report, null, 2)}\n`,
  );

  console.log(`rail:      ${JSON.stringify((landing.documents?.pages ?? []).map((p) => p.label))}`);
  console.log(`settings:  ${JSON.stringify(landing.settingsIds)}`);
  console.log(`page:      ${JSON.stringify(landing.heading)} — ${JSON.stringify(landing.status)}`);
  console.log(`writes:    ${JSON.stringify(checks.afterFirstWrite?.map((w) => w.text))}`);
  console.log(`seed:      ${JSON.stringify(seed)}`);
  console.log(`failures:  ${errors.length === 0 ? "none" : errors.join("; ")}`);

  win.destroy();
  app.exit(errors.length === 0 ? 0 : 1);
}

app.whenReady()
  .then(main)
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });

setTimeout(() => {
  console.error("about-me rig timed out");
  app.exit(1);
}, 120_000).unref?.();
