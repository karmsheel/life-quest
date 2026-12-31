/**
 * Drives Settings → Voice (TinyASR + NeuTTS Mini 1), chat dictation and
 * read-aloud in a real Electron window, producing
 * `e2e/artifacts/voice-ui.json` and `e2e/artifacts/voice-settings.png`.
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
      width: 1500,
      height: 980,
      show: true,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
      },
    });

    await win.loadURL(`${DEV_URL}/e2e/voice-ui.html`);
    await win.webContents.executeJavaScript("window.voiceUiHarnessReady");

    // 1. Voice tab is present in the 15-tab Settings nav and both local voice
    //    sections (TinyASR STT + NeuTTS Mini 1 TTS) are rendered.
    const navCheck = await win.webContents.executeJavaScript(`(() => {
      const items = Array.from(document.querySelectorAll('.settings-nav-item__label')).map(el => el.textContent.trim());
      const active = document.querySelector('.settings-nav-item.is-active .settings-nav-item__label')?.textContent?.trim();
      const status = document.querySelector('[data-testid="voice-runtime-status"]')?.textContent?.trim() ?? "";
      const ttsStatus = document.querySelector('[data-testid="voice-tts-status"]')?.textContent?.trim() ?? "";
      const tokenState = document.querySelector('[data-testid="voice-hf-token-state"]')?.textContent?.trim() ?? "";
      const downloadLabel = document.querySelector('[data-testid="voice-tts-download"]')?.textContent?.trim() ?? "";
      return { items, active, status, ttsStatus, tokenState, downloadLabel };
    })()`);
    record(
      "settings renders 15 tabs with Voice active and both TinyASR and NeuTTS sections",
      navCheck.items.length === 15 &&
        navCheck.items.includes("Voice") &&
        navCheck.active === "Voice" &&
        navCheck.status.includes("TinyASR") &&
        navCheck.ttsStatus.includes("NeuTTS Mini 1") &&
        navCheck.ttsStatus.includes("Not installed") &&
        navCheck.tokenState.includes("No Hugging Face token") &&
        navCheck.downloadLabel.includes("Download NeuTTS Mini 1 (~80 MB)"),
      `count=${navCheck.items.length}, active=${navCheck.active}, tts=${JSON.stringify(navCheck.ttsStatus)}, token=${JSON.stringify(navCheck.tokenState)}`,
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

    // 5. Saving and clearing the Hugging Face token.
    const tokenCheck = await win.webContents.executeJavaScript(`(async () => {
      const input = document.querySelector('[data-testid="voice-hf-token-input"]');
      const inputSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      const setInput = (value) => {
        inputSetter.call(input, value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      };
      const token = 'hf_ui_rig_secret_token_1234567890';
      setInput(token);
      await new Promise(r => setTimeout(r, 30));
      document.querySelector('[data-testid="voice-hf-token-save"]')?.click();
      await new Promise(r => setTimeout(r, 120));
      const afterSaveState = document.querySelector('[data-testid="voice-hf-token-state"]')?.textContent?.trim() ?? "";
      const inputAfterSave = input?.value ?? "";
      const bodyEchoesToken = document.body.textContent.includes(token);
      const saveCalls = window.__voiceHarness.calls().filter(c => c.name === 'voice.ttsSetHfToken');
      const clearButton = document.querySelector('[data-testid="voice-hf-token-clear"]');
      const clearDisabledAfterSave = clearButton?.disabled ?? true;
      clearButton?.click();
      await new Promise(r => setTimeout(r, 120));
      const afterClearState = document.querySelector('[data-testid="voice-hf-token-state"]')?.textContent?.trim() ?? "";
      const clearCalls = window.__voiceHarness.calls().filter(c => c.name === 'voice.ttsClearHfToken');
      return {
        afterSaveState,
        inputAfterSave,
        bodyEchoesToken,
        saveArg: saveCalls.at(-1)?.args?.[0] ?? null,
        saveCount: saveCalls.length,
        clearDisabledAfterSave,
        afterClearState,
        clearCount: clearCalls.length,
      };
    })()`);
    record(
      "saving and clearing the Hugging Face token updates stored state without echoing it",
      tokenCheck.afterSaveState.includes("Stored in OS secure storage") &&
        tokenCheck.afterSaveState.includes("huggingface.co") &&
        tokenCheck.inputAfterSave === "" &&
        tokenCheck.bodyEchoesToken === false &&
        tokenCheck.saveArg === "hf_ui_rig_secret_token_1234567890" &&
        tokenCheck.saveCount >= 1 &&
        tokenCheck.clearDisabledAfterSave === false &&
        tokenCheck.afterClearState.includes("No Hugging Face token") &&
        tokenCheck.clearCount >= 1,
      JSON.stringify(tokenCheck),
    );

    // 6. Downloading NeuTTS Mini 1 with the optional cloning encoder installs
    //    models + stock voices and unlocks the clone form.
    const downloadCheck = await win.webContents.executeJavaScript(`(async () => {
      const cloning = document.querySelector('[data-testid="voice-tts-include-cloning"]');
      if (cloning && !cloning.checked) cloning.click();
      await new Promise(r => setTimeout(r, 30));
      document.querySelector('[data-testid="voice-tts-download"]')?.click();
      await new Promise(r => setTimeout(r, 160));
      const status = document.querySelector('[data-testid="voice-tts-status"]')?.textContent?.trim() ?? "";
      const select = document.querySelector('[data-testid="voice-tts-voice-select"]');
      const optionCount = select ? select.querySelectorAll('option').length : 0;
      const cloneName = document.querySelector('[data-testid="voice-clone-name"]');
      const calls = window.__voiceHarness.calls().filter(c => c.name === 'voice.ttsDownloadModels');
      return {
        status,
        optionCount,
        cloneDisabled: cloneName?.disabled ?? true,
        args: calls.at(-1)?.args?.[0] ?? null,
        count: calls.length,
      };
    })()`);
    record(
      "downloading NeuTTS Mini 1 models installs stock voices and enables cloning",
      downloadCheck.status.includes("Ready · NeuTTS Mini 1") &&
        downloadCheck.optionCount === 20 &&
        downloadCheck.cloneDisabled === false &&
        downloadCheck.args?.includeCloning === true &&
        downloadCheck.count >= 1,
      JSON.stringify(downloadCheck),
    );

    // 7. Picking a voice, toggling auto-speak, and clicking Test voice / Stop.
    const ttsControlsCheck = await win.webContents.executeJavaScript(`(async () => {
      const voiceSelect = document.querySelector('[data-testid="voice-tts-voice-select"]');
      const selectSetter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
      selectSetter.call(voiceSelect, 'nora');
      voiceSelect.dispatchEvent(new Event('change', { bubbles: true }));
      await new Promise(r => setTimeout(r, 80));
      const picked = voiceSelect.value;

      const autoSpeak = document.querySelector('[data-testid="voice-tts-autospeak"]');
      const beforeAuto = autoSpeak?.getAttribute('aria-checked');
      autoSpeak?.click();
      await new Promise(r => setTimeout(r, 80));
      const afterAuto = autoSpeak?.getAttribute('aria-checked');

      const testButton = document.querySelector('[data-testid="voice-tts-test-btn"]');
      testButton?.click();
      await new Promise(r => setTimeout(r, 140));
      const speakingLabel = testButton?.textContent?.trim() ?? "";
      const speakCalls = window.__voiceHarness.calls().filter(c => c.name === 'voice.ttsSpeak');
      const speakArgs = speakCalls.at(-1)?.args?.[0] ?? null;
      testButton?.click();
      await new Promise(r => setTimeout(r, 140));
      const stoppedLabel = testButton?.textContent?.trim() ?? "";
      const stopCalls = window.__voiceHarness.calls().filter(c => c.name === 'voice.ttsStop');
      const updateCalls = window.__voiceHarness.calls().filter(c => c.name === 'voice.updateSettings');
      return {
        picked,
        beforeAuto,
        afterAuto,
        speakingLabel,
        stoppedLabel,
        speakVoiceId: speakArgs?.voiceId ?? null,
        speakText: speakArgs?.text ?? "",
        stopCount: stopCalls.length,
        updateArgs: updateCalls.slice(-2).map(c => c.args?.[0]),
      };
    })()`);
    record(
      "picking a voice, toggling auto-speak, and testing speech update the controls",
      ttsControlsCheck.picked === "nora" &&
        ttsControlsCheck.beforeAuto === "false" &&
        ttsControlsCheck.afterAuto === "true" &&
        ttsControlsCheck.speakingLabel === "Stop" &&
        ttsControlsCheck.speakVoiceId === "nora" &&
        ttsControlsCheck.speakText.includes("NeuTTS Mini 1") &&
        ttsControlsCheck.stoppedLabel === "Test voice" &&
        ttsControlsCheck.stopCount >= 1 &&
        ttsControlsCheck.updateArgs.some((args) => args?.ttsVoiceId === "nora") &&
        ttsControlsCheck.updateArgs.some((args) => args?.ttsAutoSpeak === true),
      JSON.stringify(ttsControlsCheck),
    );

    // 8. Read-aloud button on an assistant turn toggles speaking state, and
    //    starting dictation stops speech first (barge-in).
    const readAloudCheck = await win.webContents.executeJavaScript(`(async () => {
      const button = document.querySelector('[data-testid="turn-answer"] [data-testid="chat-turn-speak"]');
      const initial = { speaking: button?.getAttribute('data-speaking'), label: button?.textContent?.trim() ?? "" };
      button?.click();
      await new Promise(r => setTimeout(r, 120));
      const active = { speaking: button?.getAttribute('data-speaking'), label: button?.textContent?.trim() ?? "" };
      const speakCalls = window.__voiceHarness.calls().filter(c => c.name === 'voice.ttsSpeak');
      const speakArgs = speakCalls.at(-1)?.args?.[0] ?? null;
      const stopCountBefore = window.__voiceHarness.calls().filter(c => c.name === 'voice.ttsStop').length;
      document.querySelector('[data-testid="chat-dictate-btn"]')?.click();
      await new Promise(r => setTimeout(r, 140));
      const stopCountAfter = window.__voiceHarness.calls().filter(c => c.name === 'voice.ttsStop').length;
      const afterBargeIn = { speaking: button?.getAttribute('data-speaking'), label: button?.textContent?.trim() ?? "" };
      return {
        initial,
        active,
        speakTurnId: speakArgs?.turnId ?? null,
        speakText: speakArgs?.text ?? "",
        stopCountBefore,
        stopCountAfter,
        afterBargeIn,
      };
    })()`);
    record(
      "read aloud button toggles state on an assistant turn and dictation stops speech",
      readAloudCheck.initial.speaking === "false" &&
        readAloudCheck.initial.label === "Read aloud" &&
        readAloudCheck.active.speaking === "true" &&
        readAloudCheck.active.label === "Stop" &&
        readAloudCheck.speakTurnId === "turn-rig-tts" &&
        readAloudCheck.speakText.includes("Companion reply") &&
        readAloudCheck.stopCountAfter > readAloudCheck.stopCountBefore &&
        readAloudCheck.afterBargeIn.speaking === "false",
      JSON.stringify(readAloudCheck),
    );

    // 9. Capture proof screenshot showing both TinyASR and NeuTTS Mini 1 live.
    const shotInfo = await win.webContents.executeJavaScript(`(async () => {
      document.querySelector('[data-testid="dictation-probe"]').style.display = 'none';
      document.querySelector('[data-testid="tts-probe"]').style.display = 'none';
      const scroller = document.querySelector('.settings-overlay__main-scroll');
      if (scroller) scroller.scrollTop = 0;
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r())));
      const rects = () => {
        const stt = document.querySelector('[data-testid="voice-runtime-status"]')?.getBoundingClientRect();
        const testBtn = document.querySelector('[data-testid="voice-tts-test-btn"]')?.getBoundingClientRect();
        const clone = document.querySelector('[data-testid="voice-clone-name"]')?.getBoundingClientRect();
        return {
          sttTop: stt ? Math.round(stt.top) : null,
          ttsBottom: clone ? Math.round(clone.bottom) : null,
          height: window.innerHeight,
          width: window.innerWidth,
        };
      };
      return rects();
    })()`);
    let zoomUsed = 1;
    for (const zoom of [1, 0.9, 0.82, 0.75, 0.68, 0.62, 0.56, 0.5]) {
      win.webContents.setZoomFactor(zoom);
      await new Promise((r) => setTimeout(r, 120));
      const fit = await win.webContents.executeJavaScript(`(() => {
        const scroller = document.querySelector('.settings-overlay__main-scroll');
        if (scroller) scroller.scrollTop = 0;
        const stt = document.querySelector('[data-testid="voice-runtime-status"]')?.getBoundingClientRect();
        const testBtn = document.querySelector('[data-testid="voice-tts-test-btn"]')?.getBoundingClientRect();
        return {
          sttTop: stt ? stt.top : null,
          testBottom: testBtn ? testBtn.bottom : null,
          height: window.innerHeight,
        };
      })()`);
      zoomUsed = zoom;
      if (
        fit.sttTop !== null &&
        fit.testBottom !== null &&
        fit.sttTop >= 0 &&
        fit.testBottom <= fit.height
      ) {
        break;
      }
    }
    await win.webContents.executeJavaScript(
      "new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r())))",
    );
    await new Promise((r) => setTimeout(r, 180));
    const image = await win.webContents.capturePage();
    fs.mkdirSync(artifactsDir, { recursive: true });
    fs.writeFileSync(SHOT, image.toPNG());
    record(
      "screenshot captures Settings → Voice panel with TinyASR and NeuTTS Mini 1 live",
      fs.existsSync(SHOT) && fs.statSync(SHOT).size > 10_000,
      `bytes=${fs.existsSync(SHOT) ? fs.statSync(SHOT).size : 0}, zoom=${zoomUsed}, initial=${JSON.stringify(shotInfo)}`,
    );

    // 10. Settings search finds Voice by keyword "tinyasr".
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
