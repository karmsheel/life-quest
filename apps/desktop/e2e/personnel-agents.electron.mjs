/**
 * Drives the Agents page + dock switcher harness in a real Electron window and
 * turns the measurements into `e2e/artifacts/personnel-agents.{json,png}`.
 *
 * Run with the dev server up (`npm run dev` / Vite on 5173):
 *
 *   node e2e/personnel-agents.electron.mjs
 *
 * Exit code 0 = every invariant held. The JSON report is the repeatable
 * artifact: same command, same numbers, no eyeballing the app required.
 *
 * The feature under test: the redesigned `/personnel` page lists this vault's
 * agents ("In LifeQuest"), lists Hermes Desktop profiles found on this machine
 * ("Detected in Hermes Desktop") with their own pictures, adds a detected
 * profile to the vault and to the dock's AgentSwitcher, writes the chosen
 * areas through `settingsUpdate` (`agentScopes`), and pulls/resets the Hermes
 * Desktop picture on an agent card.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, nativeTheme } from "electron";

// An occluded window stops painting, and a window that stops painting stops
// firing requestAnimationFrame: disable backgrounding so the harness page can
// settle instead of hanging until the watchdog.
app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");

const here = path.dirname(fileURLToPath(import.meta.url));
const artifactsDir = path.join(here, "artifacts");
const url =
  process.env.LIFEQUEST_E2E_URL ??
  "http://127.0.0.1:5173/e2e/personnel-agents.html";
const DEFAULT_SIZE = { width: 1280, height: 900 };

const SAMPLE = `(() => {
  const round = (value) => Math.round(value);
  const box = (el) => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { left: round(r.left), top: round(r.top), right: round(r.right),
      bottom: round(r.bottom), width: round(r.width), height: round(r.height) };
  };
  const text = (el) => ((el && el.textContent) || "").trim();
  const cardTestId = (el) => el ? el.getAttribute("data-testid") : null;
  const attrs = (el, name) => el ? el.getAttribute(name) : null;
  const readLifeQuestCard = (el) => {
    const testid = cardTestId(el);
    const id = testid && testid.startsWith("agent-card-") ? testid.slice("agent-card-".length) : null;
    const avatarImg = el.querySelector(".agent-card__avatar img");
    const find = (prefix) => id
      ? el.querySelector('[data-testid="' + prefix + id + '"]')
      : null;
    return {
      id,
      name: text(el.querySelector(".agent-card__name")),
      meta: text(el.querySelector(".agent-card__meta")),
      status: text(el.querySelector(".agent-card__status")),
      customAvatar: Boolean(el.querySelector('[data-custom-avatar="true"]')),
      hermesAvatar: Boolean(el.querySelector('[data-hermes-avatar="true"]')),
      avatarSrc: avatarImg ? avatarImg.getAttribute("src") : null,
      box: box(el),
      pullButton: Boolean(find("agent-pull-avatar-")),
      resetButton: Boolean(find("agent-avatar-reset-")),
      allShown: attrs(find("agent-chip-all-"), "aria-pressed"),
      careerShown: attrs(find("agent-chip-career-"), "aria-pressed"),
      healthShown: attrs(find("agent-chip-health-"), "aria-pressed"),
      careerDefault: attrs(find("agent-default-career-"), "aria-pressed"),
    };
  };
  const readDetectedCard = (el) => {
    const testid = cardTestId(el);
    const id = testid ? testid.slice("detected-agent-".length) : null;
    const avatarImg = el.querySelector(".agent-discover__avatar img");
    const button = id ? el.querySelector('[data-testid="add-detected-' + id + '"]') : null;
    return {
      id,
      name: text(el.querySelector(".agent-discover__name")),
      meta: text(el.querySelector(".agent-discover__id")),
      customAvatar: Boolean(el.querySelector('[data-custom-avatar="true"]')),
      hermesAvatar: Boolean(el.querySelector('[data-hermes-avatar="true"]')),
      avatarSrc: avatarImg ? avatarImg.getAttribute("src") : null,
      box: box(el),
      addButton: Boolean(button),
      addDisabled: button ? button.disabled === true : null,
    };
  };
  const readPickerOption = (el) => {
    const testid = cardTestId(el);
    return {
      testid,
      agent: el.getAttribute("data-agent"),
      label: text(el.querySelector(".agent-switcher__name")) || el.getAttribute("aria-label"),
      blurb: text(el.querySelector(".agent-switcher__blurb")),
      disabled: el.disabled === true,
      checked: el.getAttribute("aria-checked") === "true",
    };
  };
  const lifequestCards = Array.from(
    document.querySelectorAll('[data-testid="agents-in-lifequest"] .agent-card'),
  ).map(readLifeQuestCard);
  const detectedCards = Array.from(
    document.querySelectorAll('[data-testid="agents-detected"] [data-testid^="detected-agent-"]'),
  ).map(readDetectedCard);
  const pickerTrigger = document.querySelector('[data-testid="agent-picker-trigger"]');
  return {
    viewport: { width: window.innerWidth, height: window.innerHeight },
    sheet: {
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
      scrollHeight: document.documentElement.scrollHeight,
    },
    lifequestCards,
    detectedCards,
    detectedEmpty: text(document.querySelector('[data-testid="agents-detected"] .personnel-studio__empty')),
    messages: Array.from(document.querySelectorAll(".personnel-studio .form-message")).map(text),
    errors: Array.from(document.querySelectorAll(".personnel-studio .form-error")).map(text),
    picker: {
      trigger: pickerTrigger
        ? {
            agent: pickerTrigger.getAttribute("data-agent"),
            label: pickerTrigger.getAttribute("aria-label"),
            mode: pickerTrigger.closest("[data-testid=\\"agent-picker\\"]")?.getAttribute("data-mode") ?? null,
            box: box(pickerTrigger),
          }
        : null,
      menuOpen: Boolean(document.querySelector('[data-testid="agent-picker-menu"]')),
      options: Array.from(
        document.querySelectorAll('[data-testid^="agent-picker-option-"]'),
      ).map(readPickerOption),
    },
    calls: JSON.parse(JSON.stringify(window.personnelAgentsCalls || {})),
  };
})()`;

const failures = [];
const check = (name, ok, detail) => {
  if (!ok) failures.push(`${name}: ${detail}`);
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function main() {
  nativeTheme.themeSource = "dark";

  const win = new BrowserWindow({
    ...DEFAULT_SIZE,
    show: false,
    backgroundColor: "#1a1917",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      partition: `personnel-agents-${Date.now()}`,
      backgroundThrottling: false,
    },
  });

  const run = (expression) => win.webContents.executeJavaScript(expression, true);
  const pageErrors = [];
  win.webContents.on("console-message", (event, level, message) => {
    const text =
      typeof event?.message === "string" ? event.message : typeof message === "string" ? message : "";
    const severity = typeof event?.level === "string" ? event.level : level;
    if (severity === "error" || (typeof severity === "number" && severity >= 3)) {
      pageErrors.push(String(text).slice(0, 500));
    }
  });

  const waitHarnessReady = async (timeoutMs = 25_000) => {
    const ready = run("window.personnelAgentsHarnessReady.then(() => true)");
    const timeout = new Promise((resolve) => setTimeout(() => resolve("timeout"), timeoutMs));
    const outcome = await Promise.race([ready, timeout]);
    if (outcome !== "timeout") return;
    const body = await run(
      "(() => ({ text: document.body.innerText.slice(0, 1500), html: document.body.innerHTML.length, scripts: [...document.scripts].map((s) => s.src) }))()",
    ).catch(() => null);
    throw new Error(
      `the harness page never signalled ready; page errors: ${JSON.stringify(pageErrors)}; body: ${JSON.stringify(body)}`,
    );
  };

  const sample = async () => {
    const value = await run(SAMPLE);
    if (!value) throw new Error("harness returned no sample");
    return value;
  };

  const settle = async (ms = 280) => {
    await sleep(ms);
    return sample();
  };

  const clickSelector = (selector) =>
    run(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return false;
      if (el.disabled === true) return false;
      el.click();
      return true;
    })()`);

  const waitUntil = async (expression, timeoutMs = 10_000) => {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
      if (await run(expression)) return true;
      await sleep(80);
    }
    return false;
  };

  const screenshots = [];
  const shot = async (name) => {
    await sleep(180);
    const image = await win.webContents.capturePage();
    const file = path.join(artifactsDir, `personnel-agents-${name}.png`);
    fs.mkdirSync(artifactsDir, { recursive: true });
    fs.writeFileSync(file, image.toPNG());
    return path.basename(file);
  };

  const report = { pass: false, failures, states: {}, screenshots, pageErrors };

  try {
    await win.loadURL(url);
    await waitHarnessReady();
    win.setContentSize(DEFAULT_SIZE.width, DEFAULT_SIZE.height);
    await sleep(250);

    const opened = await settle();

    // ── 1. the opened page: both rosters, avatars ───────────────────────
    const openedIds = opened.lifequestCards.map((card) => card.id).filter(Boolean);
    check(
      "In LifeQuest shows LifeQuest (hermes:lifequest) and Pi (pi)",
      openedIds.includes("hermes:lifequest") && openedIds.includes("pi"),
      `cards ${JSON.stringify(openedIds)}`,
    );
    const lifequestCard = opened.lifequestCards.find((card) => card.id === "hermes:lifequest");
    check(
      "LifeQuest card is named LifeQuest",
      lifequestCard?.name === "LifeQuest",
      `name ${JSON.stringify(lifequestCard?.name)}`,
    );
    check(
      "LifeQuest wears its Hermes Desktop avatar (data-hermes-avatar)",
      lifequestCard?.hermesAvatar === true,
      `card ${JSON.stringify(lifequestCard)}`,
    );
    const detectedIds = opened.detectedCards.map((card) => card.id).filter(Boolean);
    check(
      "Detected in Hermes Desktop lists Coder and Researcher",
      detectedIds.includes("coder") && detectedIds.includes("researcher"),
      `detected ${JSON.stringify(detectedIds)}`,
    );
    const coderDetected = opened.detectedCards.find((card) => card.id === "coder");
    const researcherDetected = opened.detectedCards.find((card) => card.id === "researcher");
    check(
      "Detected Coder reads Coder and wears its Hermes Desktop avatar",
      coderDetected?.name === "Coder" && coderDetected?.hermesAvatar === true,
      `coder ${JSON.stringify(coderDetected)}`,
    );
    check(
      "Detected Researcher reads Researcher and wears its Hermes Desktop avatar",
      researcherDetected?.name === "Researcher" && researcherDetected?.hermesAvatar === true,
      `researcher ${JSON.stringify(researcherDetected)}`,
    );
    check(
      "the dock's AgentSwitcher is mounted with a trigger",
      Boolean(opened.picker.trigger),
      `picker ${JSON.stringify(opened.picker)}`,
    );

    screenshots.push(await shot("opened"));

    // ── 2. Scan Hermes agents writes its status sentence ────────────────
    const scanClicked = await clickSelector('[data-testid="agents-scan-btn"]');
    check("Scan Hermes agents could be clicked", scanClicked, "no scan button or it was disabled");
    const scanMessageSeen = await waitUntil(
      `Array.from(document.querySelectorAll('.personnel-studio .form-message')).some((el) => /Found 4 Hermes Desktop profile/.test(el.textContent || ''))`,
    );
    const scanned = await settle();
    check(
      "Scan Hermes agents confirms with a status message",
      scanMessageSeen &&
        scanned.messages.some((message) => /Found 4 Hermes Desktop profile/.test(message)),
      `messages ${JSON.stringify(scanned.messages)}`,
    );
    check(
      "Scan Hermes agents reached hermesDiscoverProfiles",
      scanned.calls.discover > opened.calls.discover,
      `discover calls ${opened.calls.discover} -> ${scanned.calls.discover}`,
    );

    // ── 3. Add Coder: confirmation modal opens, then moves into In LifeQuest ─
    const addClicked = await clickSelector('[data-testid="add-detected-coder"]');
    check("Add to LifeQuest (Coder) could be clicked", addClicked, "no add button or it was disabled");
    const addDialogSeen = await waitUntil(
      `Boolean(document.querySelector('[data-testid="add-agent-dialog"]'))`,
    );
    check(
      "Add to LifeQuest opens the confirmation modal before binding",
      addDialogSeen,
      "add-agent-dialog did not open",
    );
    const beforeConfirm = await settle();
    check(
      "vaultAgentsAddHermes is not called before confirming the modal",
      !beforeConfirm.calls.addHermes.some(
        (input) => input?.mode === "existing" && input?.profile === "coder",
      ),
      `addHermes ${JSON.stringify(beforeConfirm.calls.addHermes)}`,
    );
    const modalControls = await run(`(() => ({
      allPressed: document.querySelector('[data-testid="add-agent-chip-all"]')?.getAttribute('aria-pressed'),
      careerArea: Boolean(document.querySelector('[data-testid="add-agent-chip-career"]')),
      careerDefault: Boolean(document.querySelector('[data-testid="add-agent-default-career"]')),
    }))()`);
    check(
      "Add confirmation modal offers area access and default-area controls",
      modalControls.allPressed === "true" && modalControls.careerArea && modalControls.careerDefault,
      `modalControls ${JSON.stringify(modalControls)}`,
    );
    screenshots.push(await shot("confirm-add"));
    const confirmClicked = await clickSelector('[data-testid="add-agent-confirm"]');
    check("Add to vault confirm button could be clicked", confirmClicked, "no confirm button or disabled");
    const coderMoved = await waitUntil(
      `(() => {
        const card = document.querySelector('[data-testid="agent-card-hermes:coder"]');
        const detected = document.querySelector('[data-testid="detected-agent-coder"]');
        const dialog = document.querySelector('[data-testid="add-agent-dialog"]');
        return Boolean(card) && !detected && !dialog;
      })()`,
    );
    check(
      "Coder moves into In LifeQuest and leaves Detected",
      coderMoved,
      "agent-card-hermes:coder missing or detected-agent-coder still present",
    );
    const pickerOpened = await clickSelector('[data-testid="agent-picker-trigger"]');
    check("the dock picker trigger could be opened", pickerOpened, "no trigger or it was disabled");
    const menuSeen = await waitUntil(
      `Boolean(document.querySelector('[data-testid="agent-picker-menu"]'))`,
    );
    const pickerState = await settle();
    check("the dock picker menu opens", menuSeen && pickerState.picker.menuOpen, "no picker menu");
    const addedCard = pickerState.lifequestCards.find((card) => card.id === "hermes:coder");
    check(
      "Coder is a card in In LifeQuest named Coder with its Hermes Desktop avatar",
      addedCard?.name === "Coder" && addedCard?.hermesAvatar === true,
      `card ${JSON.stringify(addedCard)}`,
    );
    check(
      "Add to LifeQuest reached vaultAgentsAddHermes with existing coder",
      pickerState.calls.addHermes.some(
        (input) => input?.mode === "existing" && input?.profile === "coder",
      ),
      `addHermes ${JSON.stringify(pickerState.calls.addHermes)}`,
    );
    const coderOption = pickerState.picker.options.find(
      (option) => option.agent === "hermes:coder" || option.testid === "agent-picker-option-hermes:coder",
    );
    check(
      "Coder is a selectable option in the dock's AgentSwitcher",
      Boolean(coderOption) && coderOption.disabled === false,
      `options ${JSON.stringify(pickerState.picker.options)}`,
    );

    // Close the menu again for the rest of the page work.
    await clickSelector('[data-testid="agent-picker-trigger"]');
    await waitUntil(
      `!document.querySelector('[data-testid="agent-picker-menu"]')`,
      5_000,
    );

    // ── 4. Assign Coder to Career (Shown in + Default in) ───────────────
    const shownClicked = await clickSelector('[data-testid="agent-chip-career-hermes:coder"]');
    check("the Career Shown in chip could be clicked", shownClicked, "no Career chip or disabled");
    const shownApplied = await waitUntil(
      `(() => {
        const chip = document.querySelector('[data-testid="agent-chip-career-hermes:coder"]');
        const def = document.querySelector('[data-testid="agent-default-career-hermes:coder"]');
        return chip?.getAttribute('aria-pressed') === 'true' && Boolean(def) && def.disabled !== true;
      })()`,
    );
    const afterShown = await settle();
    check(
      "Shown in Career is marked on",
      shownApplied &&
        afterShown.lifequestCards.find((card) => card.id === "hermes:coder")?.careerShown === "true",
      `card ${JSON.stringify(afterShown.lifequestCards.find((card) => card.id === "hermes:coder"))}`,
    );
    const defaultClicked = await clickSelector('[data-testid="agent-default-career-hermes:coder"]');
    check("the Career Default in chip could be clicked", defaultClicked, "no Default in chip or disabled");
    const defaultApplied = await waitUntil(
      `document.querySelector('[data-testid="agent-default-career-hermes:coder"]')?.getAttribute('aria-pressed') === 'true'`,
    );
    const assigned = await settle();
    const coderCardAfter = assigned.lifequestCards.find((card) => card.id === "hermes:coder");
    check(
      "Default in Career is marked on",
      defaultApplied && coderCardAfter?.careerDefault === "true",
      `card ${JSON.stringify(coderCardAfter)}`,
    );
    const scopePatch = [...assigned.calls.settingsUpdate]
      .reverse()
      .find(
        (patch) =>
          Array.isArray(patch?.agentScopes) &&
          patch.agentScopes.some(
            (scope) =>
              scope?.agentId === "hermes:coder" &&
              JSON.stringify(scope?.domains) === JSON.stringify(["career"]) &&
              JSON.stringify(scope?.defaultFor) === JSON.stringify(["career"]),
          ),
      );
    check(
      "settingsUpdate received agentScopes with hermes:coder in Career as default",
      Boolean(scopePatch),
      `settingsUpdate ${JSON.stringify(assigned.calls.settingsUpdate)}`,
    );

    // ── 5. Pull from Hermes, then Reset back to the Hermes avatar ────────
    const pullClicked = await clickSelector('[data-testid="agent-pull-avatar-hermes:coder"]');
    check("Pull from Hermes could be clicked", pullClicked, "no pull button or disabled");
    const pulledApplied = await waitUntil(
      `(() => {
        const card = document.querySelector('[data-testid="agent-card-hermes:coder"]');
        return Boolean(card && card.querySelector('[data-custom-avatar="true"]'));
      })()`,
    );
    const pulled = await settle();
    const pulledCard = pulled.lifequestCards.find((card) => card.id === "hermes:coder");
    check(
      "Pull from Hermes called hermesProfileAvatar(coder)",
      pulled.calls.hermesProfileAvatar.includes("coder"),
      `hermesProfileAvatar calls ${JSON.stringify(pulled.calls.hermesProfileAvatar)}`,
    );
    check(
      "Coder's picture becomes the custom avatar (data-custom-avatar)",
      pulledApplied && pulledCard?.customAvatar === true && pulledCard?.hermesAvatar === false,
      `card ${JSON.stringify(pulledCard)}`,
    );

    const resetClicked = await clickSelector('[data-testid="agent-avatar-reset-hermes:coder"]');
    check("Reset could be clicked", resetClicked, "no reset button or disabled");
    const resetApplied = await waitUntil(
      `(() => {
        const card = document.querySelector('[data-testid="agent-card-hermes:coder"]');
        return Boolean(
          card &&
            !card.querySelector('[data-custom-avatar="true"]') &&
            card.querySelector('[data-hermes-avatar="true"]')
        );
      })()`,
    );
    const reset = await settle();
    const resetCard = reset.lifequestCards.find((card) => card.id === "hermes:coder");
    check(
      "Reset returns Coder to the Hermes Desktop avatar (data-hermes-avatar)",
      resetApplied && resetCard?.hermesAvatar === true && resetCard?.customAvatar === false,
      `card ${JSON.stringify(resetCard)}`,
    );

    // ── 6. Nothing widens the page, no runtime errors ───────────────────
    for (const [label, state] of [
      ["opened", opened],
      ["reset", reset],
    ]) {
      check(
        `${label} has no horizontal overflow`,
        state.sheet.scrollWidth <= state.sheet.clientWidth + 1,
        `scrollWidth ${state.sheet.scrollWidth}px vs clientWidth ${state.sheet.clientWidth}px`,
      );
    }
    check(
      "no runtime page errors were logged",
      pageErrors.length === 0,
      `pageErrors ${JSON.stringify(pageErrors)}`,
    );
    check(
      "the page reported no inline error sentences",
      reset.errors.length === 0,
      `errors ${JSON.stringify(reset.errors)}`,
    );

    screenshots.push(await shot("added"));

    report.states = {
      opened,
      scanned,
      pickerOpened: pickerState,
      assigned,
      pulled,
      reset,
    };
    report.pass = failures.length === 0;
  } catch (error) {
    report.failures = [
      ...failures,
      `threw: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`,
    ];
    report.pass = false;
  }

  const reportFile = path.join(artifactsDir, "personnel-agents.json");
  fs.mkdirSync(artifactsDir, { recursive: true });
  fs.writeFileSync(reportFile, `${JSON.stringify(report, null, 2)}\n`);

  console.log(`report: ${reportFile}`);
  for (const failure of report.failures) console.log(`FAIL ${failure}`);
  console.log(report.pass ? "personnel agents: PASS" : "personnel agents: FAIL");

  app.exit(report.pass ? 0 : 1);
}

app.on("window-all-closed", () => {});

app
  .whenReady()
  .then(main)
  .catch((error) => {
    console.error(`personnel-agents: ${error instanceof Error ? error.stack : error}`);
    app.exit(1);
  });
