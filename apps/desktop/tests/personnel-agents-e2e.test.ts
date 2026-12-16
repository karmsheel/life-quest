import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";

/**
 * The Agents page + dock switcher + Hermes Desktop avatars, end to end.
 *
 * The rig mounts the real PersonnelStudio and the real AgentSwitcher side by
 * side over a stubbed IPC bridge, then drives the interactions the redesign
 * promises: both rosters show their agents with Hermes Desktop pictures, Scan
 * Hermes agents reports what it found, Add to LifeQuest moves Coder into the
 * vault and into the dock picker, area assignment writes `agentScopes`, and
 * Pull from Hermes / Reset swap between the custom and Hermes Desktop avatars.
 *
 * The rig needs the Vite dev server. With the server down the test fails
 * loudly rather than skipping — a skipped rig is evidence of nothing.
 */
const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const electron = require("electron") as string;

const DEV_PORT = 5173;
const REPORT = path.join(desktopRoot, "e2e/artifacts/personnel-agents.json");
const ARTIFACTS = path.join(desktopRoot, "e2e/artifacts");
const SCREENSHOTS = ["personnel-agents-opened.png", "personnel-agents-added.png"];

type Box = {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
};

type CardState = {
  id: string | null;
  name: string;
  meta: string;
  status: string;
  customAvatar: boolean;
  hermesAvatar: boolean;
  avatarSrc: string | null;
  box: Box | null;
  pullButton: boolean;
  resetButton: boolean;
  allShown: string | null;
  careerShown: string | null;
  healthShown: string | null;
  careerDefault: string | null;
};

type DetectedCard = {
  id: string | null;
  name: string;
  meta: string;
  customAvatar: boolean;
  hermesAvatar: boolean;
  avatarSrc: string | null;
  box: Box | null;
  addButton: boolean;
  addDisabled: boolean | null;
};

type PickerState = {
  trigger: { agent: string | null; label: string | null; mode: string | null; box: Box | null } | null;
  menuOpen: boolean;
  options: {
    testid: string | null;
    agent: string | null;
    label: string | null;
    blurb: string | null;
    disabled: boolean;
    checked: boolean;
  }[];
};

type Calls = {
  discover: number;
  addHermes: unknown[];
  removeHermes: string[];
  settingsUpdate: { agentScopes?: { agentId: string; domains: string[]; defaultFor: string[] }[] }[];
  hermesProfileAvatar: string[];
  switchHarness: string[];
  useHarness: string[];
};

type State = {
  viewport: { width: number; height: number };
  sheet: { scrollWidth: number; clientWidth: number; scrollHeight: number };
  lifequestCards: CardState[];
  detectedCards: DetectedCard[];
  detectedEmpty: string;
  messages: string[];
  errors: string[];
  picker: PickerState;
  calls: Calls;
};

type Report = {
  pass: boolean;
  failures: string[];
  states: {
    opened: State;
    scanned: State;
    pickerOpened: State;
    assigned: State;
    pulled: State;
    reset: State;
  };
  screenshots: string[];
  pageErrors: string[];
};

function devServerUp(): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.createConnection({ port: DEV_PORT, host: "127.0.0.1" });
    const done = (up: boolean) => {
      socket.destroy();
      resolve(up);
    };
    socket.on("connect", () => done(true));
    socket.on("error", () => done(false));
  });
}

function runDriver(): Promise<number> {
  return new Promise((resolve, reject) => {
    execFile(
      electron,
      [path.join(desktopRoot, "e2e/personnel-agents.electron.mjs")],
      {
        cwd: desktopRoot,
        timeout: 120_000,
        env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined } as NodeJS.ProcessEnv,
      },
      (error) => {
        if (error && typeof error.code !== "number") {
          reject(error);
          return;
        }
        resolve(error ? (error.code as number) : 0);
      },
    );
  });
}

const cardOf = (state: State, id: string) =>
  state.lifequestCards.find((card) => card.id === id);

describe("personnel agents e2e", () => {
  it("detects Hermes Desktop agents, adds one to LifeQuest and the dock switcher, assigns an area, and pulls/resets its avatar", async () => {
    assert.equal(
      await devServerUp(),
      true,
      `no dev server on 127.0.0.1:${DEV_PORT} — start Vite and run this rig, ` +
        "or use the bench wrapper. A skipped rig is evidence of nothing.",
    );

    fs.rmSync(REPORT, { force: true });
    for (const shot of SCREENSHOTS) fs.rmSync(path.join(ARTIFACTS, shot), { force: true });

    const exitCode = await runDriver();
    assert.equal(fs.existsSync(REPORT), true, "driver wrote no report artifact");

    const report = JSON.parse(fs.readFileSync(REPORT, "utf8")) as Report;
    assert.deepEqual(report.failures, []);
    assert.equal(report.pass, true);
    assert.equal(exitCode, 0, "driver exited non-zero");
    assert.deepEqual(report.pageErrors ?? [], [], "the page logged errors while the rig drove it");

    const { opened, scanned, pickerOpened, assigned, pulled, reset } = report.states;

    // 1 — the opened page: In LifeQuest has LifeQuest + Pi; LifeQuest wears its
    //     Hermes Desktop avatar; Detected has Coder + Researcher with avatars.
    const openedIds = opened.lifequestCards.map((card) => card.id).filter(Boolean);
    assert.ok(openedIds.includes("hermes:lifequest"), "In LifeQuest does not show hermes:lifequest");
    assert.ok(openedIds.includes("pi"), "In LifeQuest does not show pi");
    const lifequestCard = cardOf(opened, "hermes:lifequest");
    assert.ok(lifequestCard, "no card for hermes:lifequest");
    assert.equal(lifequestCard.name, "LifeQuest", "the LifeQuest card is not named LifeQuest");
    assert.equal(
      lifequestCard.hermesAvatar,
      true,
      "LifeQuest is missing its Hermes Desktop avatar (data-hermes-avatar)",
    );
    const detectedIds = opened.detectedCards.map((card) => card.id).filter(Boolean);
    assert.ok(detectedIds.includes("coder"), "Detected in Hermes Desktop does not list Coder");
    assert.ok(detectedIds.includes("researcher"), "Detected in Hermes Desktop does not list Researcher");
    const coderDetected = opened.detectedCards.find((card) => card.id === "coder");
    const researcherDetected = opened.detectedCards.find((card) => card.id === "researcher");
    assert.equal(coderDetected?.name, "Coder", "detected coder is not named Coder");
    assert.equal(coderDetected?.hermesAvatar, true, "detected Coder has no Hermes Desktop avatar");
    assert.equal(researcherDetected?.name, "Researcher", "detected researcher is not named Researcher");
    assert.equal(
      researcherDetected?.hermesAvatar,
      true,
      "detected Researcher has no Hermes Desktop avatar",
    );
    assert.ok(opened.picker.trigger, "the dock's AgentSwitcher trigger is not mounted");

    // 2 — Scan Hermes agents confirms with a status sentence and calls the bridge.
    assert.ok(
      scanned.messages.some((message) => /Found 4 Hermes Desktop profile/.test(message)),
      `scan did not confirm: ${JSON.stringify(scanned.messages)}`,
    );
    assert.ok(
      scanned.calls.discover > opened.calls.discover,
      "Scan Hermes agents did not call hermesDiscoverProfiles",
    );

    // 3 — Add to LifeQuest moves Coder into In LifeQuest and offers it in the
    //     dock's AgentSwitcher menu.
    assert.ok(
      pickerOpened.calls.addHermes.some(
        (input) => (input as { mode?: string; profile?: string })?.mode === "existing" &&
          (input as { profile?: string })?.profile === "coder",
      ),
      "vaultAgentsAddHermes was not called for existing coder",
    );
    const addedCard = cardOf(pickerOpened, "hermes:coder");
    assert.ok(addedCard, "Coder did not move into In LifeQuest");
    assert.equal(addedCard.name, "Coder", "the added card is not named Coder");
    assert.equal(addedCard.hermesAvatar, true, "added Coder lost its Hermes Desktop avatar");
    assert.equal(
      pickerOpened.detectedCards.some((card) => card.id === "coder"),
      false,
      "Coder still appears in Detected after being added",
    );
    assert.equal(pickerOpened.picker.menuOpen, true, "the dock picker menu did not open");
    const coderOption = pickerOpened.picker.options.find(
      (option) => option.agent === "hermes:coder" || option.testid === "agent-picker-option-hermes:coder",
    );
    assert.ok(coderOption, "Coder is not an option in the dock's AgentSwitcher");
    assert.equal(coderOption.disabled, false, "the Coder option is disabled");

    // 4 — Career assignment writes agentScopes through settingsUpdate.
    const assignedCard = cardOf(assigned, "hermes:coder");
    assert.equal(assignedCard?.careerShown, "true", "Coder's Shown in Career chip is not on");
    assert.equal(assignedCard?.careerDefault, "true", "Coder's Default in Career chip is not on");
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
    assert.ok(
      scopePatch,
      `settingsUpdate never received agentScopes for hermes:coder in Career: ${JSON.stringify(assigned.calls.settingsUpdate)}`,
    );

    // 5 — Pull from Hermes calls hermesProfileAvatar("coder") and applies the
    //     custom picture; Reset returns the Hermes Desktop avatar.
    assert.ok(
      pulled.calls.hermesProfileAvatar.includes("coder"),
      "Pull from Hermes did not call hermesProfileAvatar(coder)",
    );
    const pulledCard = cardOf(pulled, "hermes:coder");
    assert.equal(pulledCard?.customAvatar, true, "Coder is not wearing the custom picture after Pull");
    assert.equal(pulledCard?.hermesAvatar, false, "Coder still shows data-hermes-avatar after Pull");
    const resetCard = cardOf(reset, "hermes:coder");
    assert.equal(resetCard?.customAvatar, false, "Reset did not clear the custom picture");
    assert.equal(
      resetCard?.hermesAvatar,
      true,
      "Reset did not return Coder to the Hermes Desktop avatar",
    );

    // 6 — zero horizontal overflow on the opened and final states.
    for (const [label, state] of [
      ["opened", opened],
      ["reset", reset],
    ] as const) {
      assert.ok(
        state.sheet.scrollWidth <= state.sheet.clientWidth + 1,
        `${label} page scrolls sideways: ${state.sheet.scrollWidth}px vs ${state.sheet.clientWidth}px`,
      );
    }

    // The repeatable artifacts: the JSON report plus both frames.
    for (const shot of SCREENSHOTS) {
      assert.ok(report.screenshots.includes(shot), `the run did not record ${shot}`);
      const file = path.join(ARTIFACTS, shot);
      assert.equal(fs.existsSync(file), true, `${shot} was reported but not written`);
      assert.ok(fs.statSync(file).size > 10_000, `${shot} is too small to be real evidence`);
    }
  });
});
