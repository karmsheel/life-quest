/**
 * Drives the Remote Hermes Agents harness in a real Electron window and writes:
 *   - e2e/artifacts/remote-hermes-agents-ui.json
 *   - e2e/artifacts/remote-hermes-agents-opened.png
 *   - e2e/artifacts/remote-hermes-agents-added.png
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
  "http://127.0.0.1:5173/e2e/remote-hermes-agents.html";

const SAMPLE = `(() => {
  const text = (el) => ((el && el.textContent) || "").trim();
  const detected = Array.from(
    document.querySelectorAll('[data-testid^="detected-agent-"]'),
  ).map((el) => ({
    testid: el.getAttribute("data-testid"),
    remote: el.getAttribute("data-remote"),
    name: text(el.querySelector(".agent-discover__name")),
    meta: text(el.querySelector(".agent-discover__id")),
  }));
  const cards = Array.from(
    document.querySelectorAll('[data-testid="agents-in-lifequest"] .agent-card'),
  ).map((el) => ({
    testid: el.getAttribute("data-testid"),
    name: text(el.querySelector(".agent-card__name")),
    meta: text(el.querySelector(".agent-card__meta")),
    pullButton: Boolean(el.querySelector('[data-testid^="agent-pull-avatar-"]')),
  }));
  const mcpRows = Array.from(
    document.querySelectorAll('[data-testid^="mcp-agent-"]'),
  ).map((el) => ({
    testid: el.getAttribute("data-testid"),
    name: text(el.querySelector(".agent-mcp__name")),
    meta: text(el.querySelector(".agent-mcp__meta")),
    checkedAreas: Array.from(el.querySelectorAll('.agent-mcp__check input:checked')).map((inp) =>
      text(inp.closest("label")),
    ),
  }));
  const pickerOptions = Array.from(
    document.querySelectorAll('[data-testid^="agent-picker-option-"]'),
  ).map((el) => ({
    agent: el.getAttribute("data-agent"),
    label: text(el.querySelector(".agent-switcher__name")),
    blurb: text(el.querySelector(".agent-switcher__blurb")),
  }));
  return {
    detected,
    cards,
    mcpRows,
    pickerOptions,
    remoteErrors: text(document.querySelector('[data-testid="agents-remote-errors"]')),
    modalOpen: Boolean(document.querySelector('[data-testid="add-agent-dialog"]')),
    modalMcpNote: text(document.querySelector('[data-testid="add-agent-remote-mcp-note"]')),
    messages: Array.from(document.querySelectorAll(".personnel-studio .form-message")).map(text),
    calls: JSON.parse(JSON.stringify(window.remoteAgentsCalls || {})),
  };
})()`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const failures = [];
const check = (name, ok, detail) => {
  if (!ok) failures.push(`${name}: ${detail}`);
};

async function main() {
  nativeTheme.themeSource = "dark";
  const win = new BrowserWindow({
    width: 1280,
    height: 920,
    show: false,
    backgroundColor: "#1a1917",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      partition: `remote-hermes-agents-${Date.now()}`,
      backgroundThrottling: false,
    },
  });
  const run = (expr) => win.webContents.executeJavaScript(expr, true);
  const pageErrors = [];
  win.webContents.on("console-message", (_e, level, message) => {
    if (level >= 3) pageErrors.push(message);
  });

  await win.loadURL(url);
  await run("window.remoteAgentsHarnessReady");
  await sleep(150);

  fs.mkdirSync(artifactsDir, { recursive: true });
  const opened = await run(SAMPLE);
  const openedPng = await win.webContents.capturePage();
  fs.writeFileSync(
    path.join(artifactsDir, "remote-hermes-agents-opened.png"),
    openedPng.toPNG(),
  );

  check(
    "detected ssh profile",
    opened.detected.some(
      (d) =>
        d.testid === "detected-agent-remote:homelab:coder" &&
        d.remote === "ssh" &&
        d.meta.includes("Homelab · SSH"),
    ),
    JSON.stringify(opened.detected),
  );
  check(
    "detected remote url profile",
    opened.detected.some(
      (d) =>
        d.testid === "detected-agent-remote:vps-url:planner" &&
        d.remote === "remote" &&
        d.meta.includes("VPS · Remote"),
    ),
    JSON.stringify(opened.detected),
  );
  check(
    "unreachable remote machine note",
    opened.remoteErrors.includes("Offline Lab"),
    opened.remoteErrors,
  );

  // Open the Add confirmation modal for the SSH remote agent.
  await run(`document.querySelector('[data-testid="add-detected-remote:homelab:coder"]').click()`);
  await sleep(120);
  const modalState = await run(SAMPLE);
  check("modal opens", modalState.modalOpen, "modal did not open");
  check(
    "modal explains SSH reverse-tunnel scoped MCP",
    modalState.modalMcpNote.includes("reverse tunnel") ||
      modalState.modalMcpNote.includes("auto-tunnel") &&
      modalState.modalMcpNote.includes("read-only scoped grant"),
    modalState.modalMcpNote,
  );

  // Scope to Career and confirm.
  await run(`document.querySelector('[data-testid="add-agent-chip-career"]').click()`);
  await sleep(60);
  await run(`document.querySelector('[data-testid="add-agent-confirm"]').click()`);
  await sleep(250);

  // Switch Homelab Coder's visibility to All areas so it appears in the Overview
  // dock switcher too (its scoped MCP grant stays Career-only as confirmed above).
  await run(`document.querySelector('[data-testid="agent-chip-all-hermes:remote:homelab:coder"]').click()`);
  await sleep(120);

  // Open the dock picker so the screenshot & report also prove the switcher row.
  await run(`document.querySelector('[data-testid="agent-picker-trigger"]').click()`);
  await sleep(150);

  const added = await run(SAMPLE);
  const addedPng = await win.webContents.capturePage();
  fs.writeFileSync(
    path.join(artifactsDir, "remote-hermes-agents-added.png"),
    addedPng.toPNG(),
  );

  check(
    "remote agent moved into In LifeQuest without Pull button",
    added.cards.some(
      (c) =>
        c.testid === "agent-card-hermes:remote:homelab:coder" &&
        c.meta.includes("Homelab · SSH") &&
        c.pullButton === false,
    ),
    JSON.stringify(added.cards),
  );
  check(
    "scoped read-only MCP row appeared for Career",
    added.mcpRows.some(
      (r) =>
        r.name === "coder (Homelab)" &&
        r.meta.includes("invite door") &&
        r.checkedAreas.includes("Career"),
    ),
    JSON.stringify(added.mcpRows),
  );
  check(
    "dock AgentSwitcher lists remote agent with machine blurb",
    added.pickerOptions.some(
      (opt) =>
        opt.agent === "hermes:remote:homelab:coder" &&
        opt.blurb.includes("Homelab · SSH"),
    ),
    JSON.stringify(added.pickerOptions),
  );
  check("no runtime errors", pageErrors.length === 0, JSON.stringify(pageErrors));

  const report = {
    pass: failures.length === 0,
    failures,
    states: { opened, modalState, added },
    screenshots: [
      "remote-hermes-agents-opened.png",
      "remote-hermes-agents-added.png",
    ],
    pageErrors,
  };
  fs.writeFileSync(
    path.join(artifactsDir, "remote-hermes-agents-ui.json"),
    `${JSON.stringify(report, null, 2)}\n`,
  );
  win.destroy();
  app.exit(report.pass ? 0 : 1);
}

app.whenReady().then(main).catch((err) => {
  console.error(err);
  app.exit(1);
});
