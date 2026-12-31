/**
 * Drives Settings → Voice and the chat dictation hook in a real Electron window,
 * producing `e2e/artifacts/voice-ui.json` and `e2e/artifacts/voice-settings.png`.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, nativeTheme } from "electron";

app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");
app.commandLine.appendSwitch("disable-background-timer-throttling");

const here = path.dirname(fileURLToPath(import.meta.url));
const artifactsDir = path.join(here, "artifacts");
const userDataDir = path.join(artifactsDir, "userdata", "voice-ui");
fs.mkdirSync(userDataDir, { recursive: true });
app.setPath("userData", userDataDir);

const DEV_URL = process.env.VITE_DEV_SERVER_URL ?? "http://127.0.0.1:5173";
const REPORT = path.join(artifactsDir, "voice-ui.json");
const SHOT = path.join(artifactsDir, "voice-settings.png");

const scenarios = [];
const failures = [];

function record(name, pass, detail = null) {
  scenarios.push({ name, pass: Boolean(pass), detail });
  if (!pass) failures.push(`${name}: ${detail ?? "failed"}`);
}

app.whenReady().then(async () => {
  nativeTheme.themeSource = "dark";
  let win = null;
  try {
    win = new BrowserWindow({
      width: 1280,
      height: 900,
      show: true,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
      },
    });

    await win.loadURL(`${DEV_URL}/e2e/voice-ui.html`);
    await win.webContents.executeJavaScript("window.voiceUiHarnessReady");

    // 1. Voice tab is present in the 15-tab Settings nav and active.
    const navCheck = await win.webContents.executeJavaScript(`(() => {
      const items = Array.from(document.querySelectorAll('.settings-nav-item__label')).map(el => el.textContent.trim());
      const active = document.querySelector('.settings-nav-item.is-active .settings-nav-item__label')?.textContent?.trim();
      const status = document.querySelector('[data-testid="voice-runtime-status"]')?.textContent?.trim() ?? "";
      const phase2 = document.querySelector('[data-testid="voice-tts-phase2"]')?.textContent?.trim() ?? "";
      return { items, active, status, phase2 };
    })()`);
    record(
      "settings renders 15 tabs with Voice active and Phase 2 notice",
      navCheck.items.length === 15 &&
        navCheck.items.includes("Voice") &&
        navCheck.active === "Voice" &&
        navCheck.status.includes("TinyASR") &&
        navCheck.phase2.includes("NeuTTS Mini 1"),
      `count=${navCheck.items.length}, active=${navCheck.active}`,
    );

    // 2. Clicking dictation before installing a model shows the Settings → Voice notice.
    const missingModelNotice = await win.webContents.executeJavaScript(`(async () => {
      document.querySelector('[data-testid="chat-dictate-btn"]')?.click();
      await new Promise(r => setTimeout(r, 80));
      const notice = document.querySelector('[data-testid="chat-dictate-notice"]');
      const link = notice?.querySelector('a')?.getAttribute('href');
      return { text: notice?.textContent?.trim() ?? "", link };
    })()`);
    record(
      "dictation without a model surfaces Settings → Voice prompt",
      missingModelNotice.text.includes("TinyASR") &&
        missingModelNotice.link === "/settings?tab=voice",
      JSON.stringify(missingModelNotice),
    );

    // 3. Installing English/Russian/Ukrainian pack updates UI to Installed + Active.
    const installedCheck = await win.webContents.executeJavaScript(`(async () => {
      const row = document.querySelector('[data-testid="voice-pack-en-ru-uk"]');
      row?.querySelector('button')?.click();
      await new Promise(r => setTimeout(r, 120));
      const installed = row?.getAttribute('data-installed');
      const statusText = document.querySelector('[data-testid="voice-runtime-status"]')?.textContent?.trim() ?? "";
      const langSelect = document.querySelector('[data-testid="voice-language-select"]');
      return {
        installed,
        statusText,
        langDisabled: langSelect?.disabled ?? true,
        rowText: row?.textContent?.trim() ?? "",
      };
    })()`);
    record(
      "installing a TinyASR pack marks it active and enables language selection",
      installedCheck.installed === "true" &&
        installedCheck.langDisabled === false &&
        installedCheck.statusText.includes("Relaxed SIMD") &&
        installedCheck.rowText.includes("Active"),
      JSON.stringify(installedCheck),
    );

    // 4. Changing phone transcription mode persists through voice.updateSettings.
    const modeCheck = await win.webContents.executeJavaScript(`(async () => {
      const select = document.querySelector('[data-testid="voice-phone-mode-select"]');
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
      setter.call(select, 'local');
      select.dispatchEvent(new Event('change', { bubbles: true }));
      await new Promise(r => setTimeout(r, 80));
      const calls = window.__voiceHarness.calls().filter(c => c.name === 'voice.updateSettings');
      return { value: select.value, callCount: calls.length, lastArgs: calls.at(-1)?.args };
    })()`);
    record(
      "phone transcription mode selector updates voice settings",
      modeCheck.value === "local" && modeCheck.callCount >= 1,
      JSON.stringify(modeCheck),
    );

    // 5. Capture proof screenshot of Settings → Voice in the installed state.
    await win.webContents.executeJavaScript(
      "new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r())))",
    );
    await new Promise((r) => setTimeout(r, 150));
    const image = await win.webContents.capturePage();
    fs.mkdirSync(artifactsDir, { recursive: true });
    fs.writeFileSync(SHOT, image.toPNG());
    record(
      "screenshot captures Settings → Voice panel",
      fs.existsSync(SHOT) && fs.statSync(SHOT).size > 10_000,
      `bytes=${fs.existsSync(SHOT) ? fs.statSync(SHOT).size : 0}`,
    );

    // 6. Settings search finds Voice by keyword "tinyasr".
    const searchCheck = await win.webContents.executeJavaScript(`(async () => {
      const input = document.querySelector('[data-testid="voice-settings-search"]');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(input, 'tinyasr');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise(r => setTimeout(r, 80));
      const items = Array.from(document.querySelectorAll('.settings-nav-item__label')).map(el => el.textContent.trim());
      return { items };
    })()`);
    record(
      "settings search finds Voice via tinyasr keyword",
      searchCheck.items.length === 1 && searchCheck.items[0] === "Voice",
      JSON.stringify(searchCheck),
    );
  } catch (error) {
    failures.push(error instanceof Error ? error.stack || error.message : String(error));
  } finally {
    if (win && !win.isDestroyed()) win.destroy();
  }

  const report = {
    pass: failures.length === 0,
    failures,
    scenarios,
    screens: fs.existsSync(SHOT) ? [path.relative(artifactsDir, SHOT)] : [],
  };
  fs.mkdirSync(artifactsDir, { recursive: true });
  fs.writeFileSync(REPORT, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  app.exit(report.pass ? 0 : 1);
});
