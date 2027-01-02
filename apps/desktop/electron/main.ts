import {
  app,
  BrowserWindow,
  dialog,
  ipcMain as electronIpcMain,
  Menu,
  nativeImage,
  Notification,
  session,
  shell,
  Tray,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
} from "electron";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { atomicWriteFile, fileLockKey, withFileLock } from "@lifequest/vault-core";
// Chromium 140 (Electron 38) allocates renderer shared memory in /dev/shm.
// On a locked-down host — a container, or this project's headless bench — that
// directory is not writable and the renderer dies before the first window with
// a bare "fork failed". /tmp always works, and this app's pages are small
// enough that the cost is irrelevant. A no-op on Windows, which has no /dev/shm.
app.commandLine.appendSwitch("disable-dev-shm-usage");
import { stopMcp, setMcpPorts } from "./mcp-server.js";
import {
  setAdapterBaseUrls,
  setAdapterEgressAllowPrivateNetwork,
} from "./adapter-endpoints.ts";
import {
  setCloudroomCliE2eOverride,
  setExtensionRegistryE2eOverride,
} from "./e2e-overrides.ts";
import {
  applyWorkshopReport,
  delegateTaskToWorkshop,
  listWorkshopConnectors,
  listWorkshopWorkspaces,
  syncWorkshopRun,
  type WorkshopVaultBridge,
} from "./workshops/registry.ts";
import type {
  WorkshopApplyReportInput,
  WorkshopDelegateInput,
} from "./workshops/types.ts";
import {
  channelChangeTopics,
  channelInvalidatesDecisionList,
  channelMayChangeData,
  noteDataChanged,
  onDataChanged,
  type DataChangeTopic,
} from "./data-revision.js";
import { invalidateDecisionList } from "./decision-list-cache.js";
import * as companion from "./companion.js";
import { onCompanionSessionChanged } from "./chat-tools.ts";
import * as harness from "./harness/facade.js";
import { asAgentChoice } from "./harness/types.js";
import {
  clearPiKey,
  hasPiKey,
  piKeyIsPersisted,
  readPiSettings,
  writePiKey,
  writePiSettings,
} from "./harness/pi-settings.js";
import { endpointMoved, endpointRefusal } from "../shared/pi-endpoint.ts";
import { getFileUnsolicited, setFileUnsolicited } from "./companion-filing.js";
import { parseThemeFile, type ThemeFile } from "../shared/theme-file.ts";
import {
  LEGACY_SHOWCASE_HASHES,
  RETIRED_SHOWCASE_THEMES,
  SHOWCASE_THEMES,
} from "../shared/showcase-themes.ts";
import {
  importThemeFile,
  isThemeVersionId,
  listThemeHistory,
  MAX_THEME_BYTES,
  readThemeSnapshot,
  restoreThemeVersion,
  saveThemeFile,
  THEME_FILE,
} from "./theme-store.js";
import { readBackground, storeBackground } from "./theme-background.js";
import type {
  CompanionInstructionsInput,
  CompanionRuntimeOverride,
} from "./companion-client.js";
import * as vault from "./vault-service.js";
import * as journal from "./session-journal.js";
import * as vaultAgents from "./vault-agents.js";
import * as phone from "./phone-service.js";
import * as voice from "./voice/index.ts";
import {
  checkForUpdate,
  installUpdate,
  isUpdateInstallInFlight,
  MIN_UPDATE_POLL_MS,
  setUpdateDecisionListener,
  setUpdateFeedUrl,
  setUpdateLauncher,
  setUpdateProgressListener,
  setUpdateTrustPolicy,
  startUpdateWatch,
  type UpdateWatchNews,
} from "./updater.js";
import {
  setDeadlineDismissedOn,
  setDeadlineNotifiedOn,
  getDeadlineDismissedOn,
  getDeadlineNotifiedOn,
} from "./recent-vaults.js";
import {
  deadlinePressureGoals,
  daysUntilDeadline,
  todayLocalIso as localIsoDate,
} from "@lifequest/vault-core/pure";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
app.setName("LifeQuest");
// Only the installed app may claim the product AUMID. Windows auto-registers a
// Start Menu shortcut for any explicit AppUserModelID an unpackaged exe sets,
// so a dev run (`npm run dev`, a worktree rig) writes an `Electron.lnk` — AUMID
// `com.lifequest.desktop`, target that checkout's own `node_modules/electron.exe`.
// The shell then resolves the packaged window's taskbar button through that
// stale shortcut: its target is gone with the worktree, so Explorer draws the
// generic application glyph and ignores the icon the window itself carries.
if (process.platform === "win32" && app.isPackaged) {
  app.setAppUserModelId("com.lifequest.desktop");
}
const isDev = !app.isPackaged;

/**
 * The one e2e seam in the main process, and it is off unless a caller asks.
 *
 * An e2e rig has to do two things a normal launch cannot: point the app at a
 * throwaway profile so the operator's own `%APPDATA%\\LifeQuest` is never
 * touched, and keep the window off their desktop. Both are facts only the main
 * process can set, and neither is reachable from the renderer or a preload.
 *
 * `LIFEQUEST_E2E={"userData":"…","showWindow":false}`. Absent (the product
 * case) nothing here runs and the app behaves exactly as it always has, and
 * `showWindow` defaults to true so a rig that only wants an isolated profile
 * still gets a visible window.
 *
 * `mcpPorts` is the third fact a rig needs and cannot otherwise get: the doors
 * are 8643 and 8646 in the product, and the operator's own app holds both, so a
 * rig that watches a door bind has to move it off those ports. The listeners and
 * the url written into the Hermes profile move together (see `mcp-server.ts`).
 *
 * TWO GATES, and both matter. `__LIFEQUEST_E2E_SEAM__` is a build-time constant
 * (`true` in `dev.mjs`, `false` in `bundle-electron.mjs`) so the shipped bundle
 * contains no seam at all; `!app.isPackaged` is the runtime belt for a bundle
 * built by the dev script that is nevertheless running packaged. A packaged
 * LifeQuest therefore cannot be pointed at another profile, feed, trust policy,
 * or installer launcher by setting an environment variable.
 */
declare const __LIFEQUEST_E2E_SEAM__: boolean;
const E2E: {
  userData?: string;
  showWindow: boolean;
  mcpPorts?: { local?: number; invite?: number };
  /**
   * The phone rig: a throwaway door on a free port, and the built shell it
   * serves. Present only inside the seam gate; the product reads its own
   * Settings for these.
   */
  phone?: {
    enabled?: boolean;
    port?: number;
    publicOrigin?: string;
    staticDir?: string;
    keepInTray?: boolean;
  };
  /**
   * The update feed and the installer launcher, for the auto-update rig. Both
   * are off unless this object names them: the product always reads GitHub and
   * always hands the file to the OS.
   */
  updateFeedUrl?: string;
  updateLauncher?: { exe?: unknown; args?: unknown };
  /**
   * How often the update watch reads the feed, in milliseconds. Present only for
   * the polling rig: the product's cadence is `UPDATE_POLL_MS` (one hour), and a
   * rig that waited an hour for a tick would not test the watch at all.
   */
  updatePollMs?: number;
  /**
   * How long a chat stream may produce no bytes before the app declares it lost,
   * in milliseconds. Present only for the stalled-turn rig: the product's bound
   * is `PRODUCT_STREAM_IDLE_MS` (45 s), and a rig that waited 45 real seconds for
   * it would spend more time proving the clock than the behaviour.
   */
  streamIdleMs?: number;
  /**
   * Where the adapter transport dials, for the digital-twin rig: a loopback
   * server that answers the Sheets v4 and Notion v1 routes, so a sync can be
   * proven offline. Absent everywhere else, and the product's bases are the
   * shipped hosts (`adapter-endpoints.ts`).
   */
  adapters?: { googleSheet?: string; notion?: string; googleCalendar?: string };
  /**
   * Where the install's bytes are allowed to come from. Present only for the
   * auto-update rig, which serves them over loopback; the product leaves the
   * policy at GitHub over https.
   */
  updateTrust?: { hosts: string[]; allowHttp?: boolean; strictAssetPath?: boolean };
  /**
   * Where `theme:import` takes its next file from, for the import rig. The
   * product opens a dialog, which a rig cannot drive; a queued absolute path is
   * consumed instead, one per call. Present only inside the seam gate below, so
   * the shipped bundle has neither the branch nor the string.
   */
  themeImportSources?: string[];
  themeBackgroundSources?: string[];
  extensionRegistry?: { officialUrl?: string; allowHttp?: boolean };
  extensionLocalSources?: string[];
} = { showWindow: true };
/**
 * Whether the rig seam is live in this process.
 *
 * The one place that decides, so "the product does not do this" stays a single
 * expression: the update install confirmation is skipped only here, and the
 * shipped bundle — where `__LIFEQUEST_E2E_SEAM__` is defined false — compiles
 * this to the constant `false`.
 */
const E2E_ACTIVE =
  __LIFEQUEST_E2E_SEAM__ && !app.isPackaged && Boolean(process.env.LIFEQUEST_E2E);
/*
 * The seam itself. The gate is the build-time constant and the runtime
 * `!app.isPackaged`, both on the `if` itself: with the constant false esbuild
 * removes the whole branch (dead code), so the shipped `dist-electron/main.js`
 * contains no seam code, no seam string, and nothing to reach by setting an
 * environment variable. `dev.mjs` compiles the constant true so the rigs and
 * the bench keep the whole seam.
 */
if (__LIFEQUEST_E2E_SEAM__ && !app.isPackaged) {
  const E2E_RAW = process.env.LIFEQUEST_E2E;
  if (E2E_RAW) {
    try {
      const parsed = JSON.parse(E2E_RAW) as {
        userData?: unknown;
        showWindow?: unknown;
        mcpPorts?: { local?: unknown; invite?: unknown };
        phone?: {
          enabled?: unknown;
          port?: unknown;
          publicOrigin?: unknown;
          staticDir?: unknown;
          keepInTray?: unknown;
        };
        updateFeedUrl?: unknown;
        updateLauncher?: { exe?: unknown; args?: unknown };
        updatePollMs?: unknown;
        streamIdleMs?: unknown;
        updateTrust?: {
          hosts?: unknown;
          allowHttp?: unknown;
          strictAssetPath?: unknown;
        };
        themeImportSources?: unknown;
        themeBackgroundSources?: unknown;
        extensionRegistry?: { officialUrl?: unknown; allowHttp?: unknown };
        extensionLocalSources?: unknown;
        cloudroomCli?: { exe?: unknown; args?: unknown };
        adapters?: { googleSheet?: unknown; notion?: unknown; googleCalendar?: unknown };
      };
      if (typeof parsed.userData === "string" && parsed.userData.trim()) {
        // Realpath, not the string: `userData` must be absolute and existing
        // before Electron resolves its own paths, and a typo here would silently
        // fall back to the operator's profile.
        E2E.userData = fs.realpathSync(parsed.userData);
      }
      if (parsed.showWindow === false) E2E.showWindow = false;
      const local = parsed.mcpPorts?.local;
      const invite = parsed.mcpPorts?.invite;
      if (typeof local === "number" || typeof invite === "number") {
        E2E.mcpPorts = {
          ...(typeof local === "number" ? { local } : {}),
          ...(typeof invite === "number" ? { invite } : {}),
        };
      }
      if (parsed.phone && typeof parsed.phone === "object") {
        const rawPhone = parsed.phone;
        E2E.phone = {
          ...(rawPhone.enabled === true || rawPhone.enabled === false
            ? { enabled: rawPhone.enabled }
            : {}),
          ...(typeof rawPhone.port === "number" ? { port: rawPhone.port } : {}),
          ...(typeof rawPhone.publicOrigin === "string" && rawPhone.publicOrigin.trim()
            ? { publicOrigin: rawPhone.publicOrigin.trim() }
            : {}),
          ...(typeof rawPhone.staticDir === "string" && rawPhone.staticDir.trim()
            ? { staticDir: rawPhone.staticDir.trim() }
            : {}),
          ...(rawPhone.keepInTray === true || rawPhone.keepInTray === false
            ? { keepInTray: rawPhone.keepInTray }
            : {}),
        };
      }
      if (
        typeof parsed.updateFeedUrl === "string" &&
        parsed.updateFeedUrl.trim()
      ) {
        E2E.updateFeedUrl = parsed.updateFeedUrl;
      }
      if (
        typeof parsed.updatePollMs === "number" &&
        Number.isFinite(parsed.updatePollMs) &&
        parsed.updatePollMs >= MIN_UPDATE_POLL_MS
      ) {
        E2E.updatePollMs = Math.round(parsed.updatePollMs);
      }
      if (
        typeof parsed.streamIdleMs === "number" &&
        Number.isFinite(parsed.streamIdleMs) &&
        parsed.streamIdleMs >= 500
      ) {
        E2E.streamIdleMs = Math.round(parsed.streamIdleMs);
      }
      // A rig cannot let the app launch a real installer, and cannot read an
      // assertion out of a process it did not start: the launcher is replaced
      // by one the rig owns, which records the file it was handed.
      if (
        parsed.updateLauncher &&
        typeof parsed.updateLauncher.exe === "string" &&
        parsed.updateLauncher.exe.trim()
      ) {
        E2E.updateLauncher = {
          exe: parsed.updateLauncher.exe,
          args: Array.isArray(parsed.updateLauncher.args)
            ? parsed.updateLauncher.args.filter(
                (arg): arg is string => typeof arg === "string",
              )
            : [],
        };
      }
      const hosts = parsed.updateTrust?.hosts;
      if (
        Array.isArray(hosts) &&
        hosts.length > 0 &&
        hosts.every((host): host is string => typeof host === "string")
      ) {
        E2E.updateTrust = {
          hosts,
          allowHttp: parsed.updateTrust?.allowHttp === true,
          strictAssetPath: parsed.updateTrust?.strictAssetPath === true,
        };
      }
      // The import rig's queue. Absolute paths only: the handler reads whatever
      // it is given, and a relative one would resolve against the process's
      // working directory rather than the fixture the rig wrote.
      const importSources = parsed.themeImportSources;
      if (Array.isArray(importSources)) {
        const absolute = importSources.filter(
          (source): source is string =>
            typeof source === "string" && path.isAbsolute(source),
        );
        if (absolute.length > 0) E2E.themeImportSources = absolute;
      }
      // The background rig's queue: the same absolute-path rule, because the
      // picture's source path is the whole capability `storeBackground` reads.
      const backgroundSources = parsed.themeBackgroundSources;
      if (Array.isArray(backgroundSources)) {
        const absolute = backgroundSources.filter(
          (source): source is string =>
            typeof source === "string" && path.isAbsolute(source),
        );
        if (absolute.length > 0) E2E.themeBackgroundSources = absolute;
      }
      if (parsed.extensionRegistry && typeof parsed.extensionRegistry === "object") {
        const rawExt = parsed.extensionRegistry;
        const officialUrl =
          typeof rawExt.officialUrl === "string" && rawExt.officialUrl.trim()
            ? rawExt.officialUrl.trim()
            : undefined;
        const allowHttp = rawExt.allowHttp === true;
        if (officialUrl || allowHttp) {
          E2E.extensionRegistry = { ...(officialUrl ? { officialUrl } : {}), allowHttp };
          setExtensionRegistryE2eOverride(E2E.extensionRegistry);
        }
      }
      // The workshop rig's stand-in for `room-cli`: an executable the rig owns
      // that answers `status`, `project list`, `thread spawn`, `thread show`,
      // and `thread output`, so the Cloudroom ADE connector is proven without a
      // live Cloudroom session.
      if (
        parsed.cloudroomCli &&
        typeof parsed.cloudroomCli.exe === "string" &&
        parsed.cloudroomCli.exe.trim()
      ) {
        setCloudroomCliE2eOverride({
          exe: parsed.cloudroomCli.exe.trim(),
          args: Array.isArray(parsed.cloudroomCli.args)
            ? parsed.cloudroomCli.args.filter(
                (arg): arg is string => typeof arg === "string",
              )
            : [],
        });
      }
      if (Array.isArray(parsed.extensionLocalSources)) {
        const absolute = parsed.extensionLocalSources.filter(
          (source): source is string =>
            typeof source === "string" && path.isAbsolute(source),
        );
        if (absolute.length > 0) E2E.extensionLocalSources = absolute;
      }
      // The adapters' hosting twin. Only strings are read; `setAdapterBaseUrls`
      // refuses anything that is not an http(s) base, so a malformed value
      // leaves the shipped hosts in force.
      if (parsed.adapters && typeof parsed.adapters === "object") {
        const adapters: {
          googleSheet?: string;
          notion?: string;
          googleCalendar?: string;
        } = {};
        if (typeof parsed.adapters.googleSheet === "string") {
          adapters.googleSheet = parsed.adapters.googleSheet;
        }
        if (typeof parsed.adapters.notion === "string") {
          adapters.notion = parsed.adapters.notion;
        }
        if (typeof parsed.adapters.googleCalendar === "string") {
          adapters.googleCalendar = parsed.adapters.googleCalendar;
        }
        E2E.adapters = adapters;
      }
    } catch (err) {
      console.error("[e2e] LIFEQUEST_E2E is not valid JSON; ignoring:", err);
    }
  }
  // The seam's effects live inside the same gate as its parse: in the shipped
  // bundle this whole block is dead code and dropped, so there is nothing to
  // reach even by setting the environment variable.
  if (E2E.userData) {
    app.setPath("userData", E2E.userData);
  }
  if (E2E.mcpPorts) {
    // Before any window or vault: a door binds with whatever is set here.
    setMcpPorts(E2E.mcpPorts);
  }
  if (E2E.phone) {
    // Same reason as the MCP ports: the phone door reads its port and address
    // when a vault opens, so the seam sets them before any window exists.
    phone.configurePhoneFromE2e(E2E.phone);
  }
  if (E2E.streamIdleMs !== undefined) {
    // The chat stream's silence bound, shortened for the stalled-turn rig only.
    // The product keeps its own 45 seconds because this line never runs.
    companion.setChatStreamIdleMs(E2E.streamIdleMs);
  }
  if (E2E.updateFeedUrl) {
    setUpdateFeedUrl(E2E.updateFeedUrl);
  }
  if (typeof E2E.updateLauncher?.exe === "string") {
    setUpdateLauncher({
      exe: E2E.updateLauncher.exe,
      args: (E2E.updateLauncher.args as string[] | undefined) ?? [],
    });
  }
  if (E2E.updateTrust) {
    setUpdateTrustPolicy({
      hosts: E2E.updateTrust.hosts,
      allowHttp: E2E.updateTrust.allowHttp === true,
      strictAssetPath: E2E.updateTrust.strictAssetPath === true,
    });
  }
  if (E2E.adapters) {
    // Before any vault opens: a sync dials whatever is in force, and the twin
    // rig's server answers those bases. The product leaves them at the shipped
    // hosts because this line does not run in a shipped build.
    setAdapterBaseUrls(E2E.adapters);
    // The twin the rig answers from is on loopback, which the shipped egress
    // guard refuses; this seam-only flag lets a `url` adapter reach it.
    setAdapterEgressAllowPrivateNetwork(true);
  }
}

// One live studio per profile. When the operator closes the window to the
// system tray and later clicks the desktop/Start Menu shortcut, focus the
// existing window instead of launching a second instance that collides on
// ports 8643 and 8647. E2E rigs isolate themselves via throwaway profiles.
const hasSingleInstanceLock = E2E_ACTIVE ? true : app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) {
  app.quit();
} else if (!E2E_ACTIVE) {
  app.on("second-instance", () => {
    showProductWindow();
  });
}

const TITLEBAR_OVERLAY_HEIGHT = 32;
const DEFAULT_OVERLAY_COLOR = "#1a1917";
const DEFAULT_OVERLAY_SYMBOL = "#e8e4dc";

function usesTitleBarOverlay(): boolean {
  return process.platform === "win32" || process.platform === "linux";
}

/**
 * One line of vault-supplied text, safe for OS chrome.
 *
 * Control characters (including newlines, which a notification would split on)
 * collapse to a space; the run collapses; the length is bounded. The caller owns
 * the fixed prefix, so the vault can never choose what the notification claims
 * to be about.
 */
function sanitizeNotificationText(value: unknown, maxLength: number): string {
  const text = typeof value === "string" ? value : "";
  const cleaned = text
    .replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned.length > maxLength
    ? `${cleaned.slice(0, Math.max(0, maxLength - 1))}…`
    : cleaned;
}

function windowFromEvent(event: { sender: Electron.WebContents }): BrowserWindow | null {
  return BrowserWindow.fromWebContents(event.sender);
}

function registerWindowAccelerators(win: BrowserWindow) {
  win.webContents.on("before-input-event", (event, input) => {
    if (input.type !== "keyDown") return;
    const ctrl = input.control || input.meta;
    const key = input.key.toLowerCase();

    if (ctrl && !input.alt && !input.shift && key === "r") {
      event.preventDefault();
      win.reload();
      return;
    }
    // DevTools is a development tool. In a packaged build it is the whole
    // preload bridge in a REPL: anyone at the keyboard could read or rewrite the
    // vault, approve agent tool calls, and run the updater. Gate both the
    // shortcut and (in `createWindow`) the `devTools` preference on `isDev`.
    if (isDev && ctrl && input.shift && !input.alt && key === "i") {
      event.preventDefault();
      win.webContents.toggleDevTools();
      return;
    }
    if (isDev && input.key === "F12") {
      event.preventDefault();
      win.webContents.toggleDevTools();
      return;
    }
    if (input.key === "F11") {
      event.preventDefault();
      win.setFullScreen(!win.isFullScreen());
      return;
    }
    if (ctrl && !input.alt && !input.shift && key === "q") {
      event.preventDefault();
      requestQuit();
    }
  });
}

/**
 * The product's one window.
 *
 * Two things key off this object and nothing else: the packaged-build IPC
 * allowlist (the only WebContents that may call a handler) and the identity of
 * "the window main created" when deciding whether a navigation guard belongs on
 * it. Rig-created harness windows are deliberately not tracked: they are the
 * rig's, they are unpackaged-only, and the dev IPC rule below covers them.
 */
let productWindow: BrowserWindow | null = null;
let appTray: Tray | null = null;
let isQuitting = false;

function requestQuit(): void {
  isQuitting = true;
  app.quit();
}

function showProductWindow(): void {
  const target = productWindow;
  if (!target || target.isDestroyed()) {
    void createWindow();
    return;
  }
  if (target.isMinimized()) target.restore();
  target.show();
  target.focus();
}

function destroyTray(): void {
  if (!appTray) return;
  try {
    appTray.destroy();
  } catch {
    // Destroying an already-gone tray must never block shutdown.
  }
  appTray = null;
}

function trayIconImage(): Electron.NativeImage {
  const iconPath = windowIcon();
  if (!iconPath) return nativeImage.createEmpty();
  const img = nativeImage.createFromPath(iconPath);
  if (process.platform !== "win32" && !img.isEmpty()) {
    return img.resize({ width: 16, height: 16 });
  }
  return img;
}

/**
 * Keep the system tray icon synchronized with Settings → Phone ("Keep running
 * in tray"). Returns true when a live tray icon exists so window-close knows
 * hiding the window will leave a visible way back in.
 */
function syncTray(): boolean {
  if (isQuitting || !phone.shouldKeepInTray()) {
    destroyTray();
    // Never leave the operator with a hidden window and no tray icon.
    if (
      !isQuitting &&
      !E2E_ACTIVE &&
      productWindow &&
      !productWindow.isDestroyed() &&
      !productWindow.isVisible()
    ) {
      showProductWindow();
    }
    return false;
  }

  if (!appTray) {
    try {
      const tray = new Tray(trayIconImage());
      tray.on("click", () => showProductWindow());
      tray.on("double-click", () => showProductWindow());
      appTray = tray;
    } catch {
      appTray = null;
      return false;
    }
  }

  const listening = phone.isPhoneDoorListening();
  appTray.setToolTip(
    listening ? "LifeQuest — Phone door active" : "LifeQuest",
  );
  appTray.setContextMenu(
    Menu.buildFromTemplate([
      { label: "Open LifeQuest", click: () => showProductWindow() },
      {
        label: listening ? "Phone door: listening" : "Phone door: waiting for vault",
        enabled: false,
      },
      { type: "separator" },
      { label: "Quit LifeQuest", click: () => requestQuit() },
    ]),
  );
  return true;
}

function productWindowWebContentsId(): number | null {
  if (!productWindow || productWindow.isDestroyed()) return null;
  return productWindow.webContents.id;
}

/** The renderer's URL: the Vite server in dev, the packaged file otherwise. */
const DEV_SERVER_URL =
  process.env.VITE_DEV_SERVER_URL ?? "http://localhost:5173";

/** The document the packaged app loads — and the only file document it may be. */
const APP_INDEX_PATH = path.join(__dirname, "../dist/index.html");

/** A host that can only be this machine. Never a name a DNS record can answer. */
function isLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  return host === "localhost" || host === "127.0.0.1" || host === "::1";
}

/** The dev server's port, so a loopback page on some other port is not "the app". */
function devServerPort(): string {
  try {
    return new URL(DEV_SERVER_URL).port || "80";
  } catch {
    return "5173";
  }
}

/**
 * Whether a URL is the app's own document.
 *
 * In dev that is any path on the Vite origin — the product window and the rig
 * harness pages are served from it. In a packaged build it is exactly the
 * `dist/index.html` the window was told to load, and nothing else on disk.
 */
function isAppDocumentUrl(rawUrl: string): boolean {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return false;
  }
  if (isDev) {
    try {
      return url.origin === new URL(DEV_SERVER_URL).origin;
    } catch {
      return false;
    }
  }
  if (url.protocol !== "file:") return false;
  try {
    return fileURLToPath(url) === APP_INDEX_PATH;
  } catch {
    return false;
  }
}

/**
 * Open an https URL in the operator's own browser, and nothing else.
 *
 * This is the *only* way renderer content reaches `shell.openExternal`: parsed
 * with `new URL` (not a regex), https only, with a host and without userinfo.
 * An `http:` link is deliberately a no-op — an in-app link should never be able
 * to make the app launch a browser at a loopback address or an ambiguous URL,
 * and the product only ever links to https.
 */
function openExternalHttps(rawUrl: string): void {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return;
  }
  if (url.protocol !== "https:") return;
  if (!url.hostname || url.username || url.password) return;
  void shell.openExternal(url.href).catch(() => {
    // The browser failing to start is not a reason to take the app down.
  });
}

/**
 * Confine one window to the app's own document.
 *
 * Electron's default is to let the renderer navigate anywhere, and the preload
 * is attached to the WebContents — so a navigation to a foreign origin would
 * run `preload.js` (and expose the whole `window.lifequest` bridge) to that
 * origin. These guards are the control that keeps a link click, a `location`
 * assignment, a meta refresh, or a server redirect on the app document:
 *
 *  - `will-navigate` (main frame, user/page initiated): allow only the app
 *    document; a denied https link is the operator asking to see that page, so
 *    it goes to the system browser; an http link is simply refused.
 *  - `will-frame-navigate`: any subframe is someone else's document. The app has
 *    no iframes; deny, and never open a browser from one.
 *  - `will-redirect`: a redirect is the server talking, not the operator. Deny
 *    an off-document hop without opening anything.
 *  - `setWindowOpenHandler`: `window.open`/`target=_blank` may not create a
 *    child BrowserWindow at all; an https URL is handed to the browser instead.
 *
 * Attached per window main creates (`createWindow`), not app-wide: rig-created
 * harness windows are the rig's own and must keep loading whatever they test.
 */
function installContentGuards(win: BrowserWindow): void {
  const contents = win.webContents;

  contents.on("will-navigate", (details) => {
    if (isAppDocumentUrl(details.url)) return;
    details.preventDefault();
    openExternalHttps(details.url);
  });

  contents.on("will-frame-navigate", (details) => {
    if (details.isMainFrame && isAppDocumentUrl(details.url)) return;
    // Sandboxed HTML artifact iframes use `srcdoc` (`about:srcdoc`) with
    // `sandbox="allow-scripts"` (never `allow-same-origin`) and a strict CSP
    // that blocks all network access. Every other subframe URL stays denied.
    if (!details.isMainFrame && details.url === "about:srcdoc") return;
    details.preventDefault();
  });

  contents.on("will-redirect", (details) => {
    if (isAppDocumentUrl(details.url)) return;
    details.preventDefault();
  });

  contents.setWindowOpenHandler((details) => {
    openExternalHttps(details.url);
    return { action: "deny" };
  });

  // `<webview>` is not used by this app (the preference is off by default), and
  // a renderer must not be able to create one: it would be a second frame with
  // its own preload. Refuse every attach outright.
  contents.on("will-attach-webview", (event) => {
    event.preventDefault();
  });
}

/**
 * Whether this IPC event comes from a frame the app is willing to serve.
 *
 * Every channel goes through this (see the `ipcMain` facade). The rules:
 *
 *  - the sender must be a top-level frame (a subframe is never the app);
 *  - a packaged build: the sender must be *the* product window and the frame
 *    must be loading the app document. Nothing else exists or is accepted;
 *  - unpackaged/dev: the bench's dev server is the trust boundary. The product
 *    window and the rig-created windows that load harness pages from that same
 *    loopback port may call IPC — which is what keeps the existing rigs on the
 *    real bridge — while a frame that navigated to any other origin is refused.
 *
 * `senderFrame` is null when the frame is already gone; null is a refusal.
 */
function isTrustedIpcSender(event: IpcMainInvokeEvent | IpcMainEvent): boolean {
  const frame = event.senderFrame;
  if (!frame || frame.parent !== null) return false;
  if (event.sender.mainFrame !== frame) return false;
  let url: URL;
  try {
    url = new URL(frame.url);
  } catch {
    return false;
  }
  if (isDev) {
    if (url.protocol !== "http:" && url.protocol !== "https:") return false;
    return isLoopbackHost(url.hostname) && url.port === devServerPort();
  }
  if (event.sender.id !== productWindowWebContentsId()) return false;
  return isAppDocumentUrl(frame.url);
}

/**
 * The Decision writes that keep the inbox's cached list true themselves.
 *
 * Every other mutating channel invalidates that cache (see
 * `decision-list-cache.ts`), because any of them can change what a
 * `decision:list` would answer — a database row the labels resolve against, a
 * page a proposal targets. These three are the exception: each one returns the
 * record it wrote, and the vault service patches that record into the cached
 * list. Invalidating for them as well would make an approve burst re-read the
 * whole Decisions directory between every card, which is exactly the wait this
 * change exists to remove.
 *
 * A FAILED decision write is not in this set's way: the patch inside the vault
 * service only runs when the write returned ok, so a refusal leaves the cached
 * list exactly as valid as it was.
 */
const DECISION_WRITE_CHANNELS: ReadonlySet<string> = new Set([
  "decision:create",
  "decision:amend",
  "decision:resolve",
]);

/**
 * `ipcMain`, with the live-dashboard notice added and every sender checked.
 *
 * Every channel below is registered through this object rather than through
 * Electron's registrar directly, so "which channels announce a change" is one
 * list in `data-revision.ts` instead of a decision taken again at each of the
 * hundred-odd registration sites — and a channel added later is covered by
 * whatever that list says about it rather than by whether its author remembered.
 *
 * The same facade is where the decisions inbox's cached list is invalidated: it
 * is the one place every renderer write passes through, and the cache may only
 * be trusted for as long as the app's own change signal says nothing moved.
 *
 * The sender check lives here for the same reason: Electron's checklist asks
 * every handler to validate `event.sender`/`senderFrame`, and one facade means a
 * channel added tomorrow is covered without anyone remembering to check. An
 * invoke from a refused frame rejects; a fire-and-forget send from one is
 * dropped.
 *
 * The notice is sent once a handler has settled, and only for a channel the list
 * names. Both of those are load-bearing. The filter, because a card's repaint
 * re-enters this same registrar to read (`view:runSaved`, `db:get`), so a READ
 * that announced a change would drive the cards to re-run for ever. And
 * "settled" rather than "resolved successfully": a handler that throws AFTER it
 * has written still changed the vault, and a board left showing the old numbers
 * because the write reported badly is the bug this exists to fix. The notice
 * carries no payload, so a spurious one costs a repaint and nothing else.
 *
 * `any` on the listener's arguments is deliberate. The handlers below take every
 * shape an IPC channel can carry, and Electron's own `handle` is typed the same
 * way; narrowing it here would make the registrar refuse the handlers it exists
 * to register.
 */
const ipcMain = {
  handle(
    channel: string,
    listener: (event: IpcMainInvokeEvent, ...args: any[]) => unknown,
  ): void {
    electronIpcMain.handle(channel, async (event, ...args: unknown[]) => {
      if (!isTrustedIpcSender(event)) {
        throw new Error(
          `LifeQuest refused ${channel} from a frame that is not the app window.`,
        );
      }
      try {
        return await listener(event, ...args);
      } finally {
        if (channelMayChangeData(channel)) {
          // A Decision write patched the cached list itself; only channels that
          // touch decisions, domains, or database schemas/rows invalidate it.
          if (
            !DECISION_WRITE_CHANNELS.has(channel) &&
            channelInvalidatesDecisionList(channel)
          ) {
            invalidateDecisionList();
          }
          noteDataChanged(channelChangeTopics(channel));
        }
      }
    });
  },
  on(channel: string, listener: (event: IpcMainEvent, ...args: any[]) => void): void {
    electronIpcMain.on(channel, (event, ...args: unknown[]) => {
      if (!isTrustedIpcSender(event)) return;
      listener(event, ...args);
    });
  },
};

/**
 * Publish the vault's change signal to every open window.
 *
 * Coalesced to one message per frame: a single agent action can write several
 * times (a Decision that inserts twenty rows, a kit install that writes a
 * registry, pages, pins and a log line), and twenty messages would be twenty
 * repaints of the same board. One per frame is what the eye can see anyway.
 *
 * A window that is mid-teardown is skipped rather than awaited: the notice is
 * about a change that is already on disk, and the next window to open reads it.
 */
function startDataChangeBroadcast(): void {
  let pendingRevision: number | null = null;
  let pendingTopics: Set<DataChangeTopic> | null = null;
  let pendingDomainSlug: string | null = null;
  let flush: NodeJS.Timeout | null = null;
  const send = () => {
    flush = null;
    const revision = pendingRevision;
    const topicsSet = pendingTopics;
    const domainSlug = pendingDomainSlug;
    pendingRevision = null;
    pendingTopics = null;
    pendingDomainSlug = null;
    if (revision === null) return;
    const topics: DataChangeTopic[] =
      !topicsSet || topicsSet.has("all") ? ["all"] : [...topicsSet];
    const payload = { revision, topics, domainSlug };
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send("vault:dataChanged", payload);
    }
  };
  onDataChanged((revision, notice) => {
    pendingRevision = revision;
    if (!pendingTopics) pendingTopics = new Set();
    for (const topic of notice.topics) pendingTopics.add(topic);
    if (notice.domainSlug) pendingDomainSlug = notice.domainSlug;
    if (flush === null) flush = setTimeout(send, 16);
  });
}

/**
 * The companion's status, pushed to whatever window is open when it moves.
 *
 * The status is not a launch-time constant any more: the model probe answers a
 * round-trip after the ready status is published, so "is this profile's model
 * still routable?" arrives late by design. Without this the renderer would keep
 * the first answer forever — which is exactly how the warning became
 * unreachable in the first place: the probe was broken, and even fixed, nothing
 * would have carried its verdict to the settings surface.
 *
 * Every window, because the status is the app's, not one window's: a second
 * window opened later reads `companion:status` for itself on mount.
 */
function startCompanionStatusBroadcast(): void {
  harness.onHarnessStatusChanged((status) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send("companion:statusChanged", status);
    }
  });
}

/**
 * The agent of the open vault, pushed to every window when it changes.
 *
 * A vault open applies its binding without the renderer asking, so a studio that
 * is already on screen has to hear that "the companion" is now a different
 * agent — and the harness id can move while neither agent's status does. A vault
 * switch itself rides the vault snapshot; this event is only about the agent.
 */
function startCompanionHarnessBroadcast(): void {
  vaultAgents.onHarnessChanged((payload) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) {
        win.webContents.send("companion:harnessChanged", payload);
      }
    }
  });
}

/**
 * Companion session flags changed from main (for example, the companion called
 * `archive_chat`), pushed to every open window so the sidebar and tab strip
 * reflect the change immediately without waiting for a manual refresh.
 */
function startCompanionSessionBroadcast(): void {
  onCompanionSessionChanged((payload) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) {
        win.webContents.send("companion:sessionChanged", payload);
      }
    }
  });
}

function registerIpcHandlers() {
  ipcMain.handle("vault:create", (_e, rootPath: string, name?: string) =>
    vault.vaultCreate(rootPath, name),
  );
  ipcMain.handle("vault:open", async (_e, rootPath: string) => {
    const res = await vault.vaultOpen(rootPath);
    // The stored rate is stale the moment the app has been closed for an hour,
    // and a card drawn before the timer's first tick would show the old number
    // without saying so. A read on open is cheap and makes the first draw
    // correct; it is a refresh of a stored setting, not a Decision.
    if (res.ok) {
      void refreshFxNow();
      // Vault-installed themes become visible as soon as the vault opens.
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) win.webContents.send("theme:changed");
      }
      // Background update check for opted-in extensions only (autoUpdate defaults to false).
      void vault.extensionsCheckUpdates().then((check) => {
        if (!check.ok || check.value.updated.length === 0) return;
        noteDataChanged(["extensions", "pins", "log"]);
        for (const win of BrowserWindow.getAllWindows()) {
          if (win.isDestroyed()) continue;
          win.webContents.send("extensions:updated", check.value.updated);
          if (check.value.updated.some((n) => n.kind === "theme")) {
            win.webContents.send("theme:changed");
          }
        }
      });
    }
    return res;
  });
  ipcMain.handle("vault:getSnapshot", () => vault.vaultGetSnapshot());
  ipcMain.handle("vault:listRecent", () => vault.vaultListRecent());

  ipcMain.handle("dialog:openDirectory", async () => {
    const win = BrowserWindow.getFocusedWindow();
    const result = win
      ? await dialog.showOpenDialog(win, {
          properties: ["openDirectory", "createDirectory"],
        })
      : await dialog.showOpenDialog({
          properties: ["openDirectory", "createDirectory"],
        });
    if (result.canceled || result.filePaths.length === 0) return null;
    return result.filePaths[0] ?? null;
  });

  ipcMain.handle(
    "domain:create",
    (_e, input: { name: string; slug?: string }) => vault.domainCreate(input),
  );
  ipcMain.handle(
    "domain:update",
    (
      _e,
      slug: string,
      patch: Parameters<typeof vault.domainUpdate>[1],
    ) => vault.domainUpdate(slug, patch),
  );
  ipcMain.handle("domain:archive", (_e, slug: string) =>
    vault.domainArchive(slug),
  );
  ipcMain.handle("domain:unarchive", (_e, slug: string) =>
    vault.domainUnarchive(slug),
  );
  ipcMain.handle("domain:unlock", (_e, slug: string) =>
    vault.domainUnlock(slug),
  );
  ipcMain.handle("domain:delete", (_e, slug: string) =>
    vault.domainDelete(slug),
  );
  ipcMain.handle("domain:setActive", (_e, slug: string | null) =>
    vault.domainSetActive(slug),
  );
  ipcMain.handle("domain:getActive", () => vault.domainGetActive());

  // The onboarding interview. Three operator verbs, each one a vault write, so
  // each is a mutating channel in data-revision.ts and every window repaints
  // from the fresh snapshot — the welcome, continue and confirmation cards are
  // gated on it, and a card that only appeared after a reload would be the
  // first-run bug this whole slice exists to avoid.
  ipcMain.handle("onboarding:start", () => vault.onboardingStart());
  ipcMain.handle(
    "onboarding:confirm",
    (_e, options?: Parameters<typeof vault.onboardingConfirm>[0]) =>
      vault.onboardingConfirm(options),
  );
  ipcMain.handle("onboarding:discard", () => vault.onboardingDiscard());

  // KAR-55 domain databases
  ipcMain.handle("db:list", (_e, domainSlug: string | null) => vault.dbList(domainSlug));
  ipcMain.handle("db:get", (_e, slug: string, dbId: string) => vault.dbGet(slug, dbId));
  ipcMain.handle("db:create", (_e, slug: string, input: { name: string }) => vault.dbCreate(slug, input));
  ipcMain.handle("db:setIcon", (_e, slug: string, dbId: string, icon: string | null) => vault.dbSetIcon(slug, dbId, icon));
  ipcMain.handle("db:addColumn", (_e, slug: string, dbId: string, input: Parameters<typeof vault.dbAddColumn>[2]) => vault.dbAddColumn(slug, dbId, input));
  ipcMain.handle("db:listRows", (_e, slug: string, dbId: string) => vault.dbListRows(slug, dbId));
  ipcMain.handle("db:getRow", (_e, slug: string, dbId: string, rowId: string) => vault.dbGetRow(slug, dbId, rowId));
  ipcMain.handle("db:upsertRow", (_e, slug: string, dbId: string, input: { id?: string; cells: Record<string, unknown> }) => vault.dbUpsertRow(slug, dbId, input));
  ipcMain.handle("db:deleteRow", (_e, slug: string, dbId: string, rowId: string) => vault.dbDeleteRow(slug, dbId, rowId));
  ipcMain.handle("db:fileSave", (_e, slug: string, input: { bytes: Uint8Array; mime: string; name: string }) => vault.dbFileSave(slug, input));
  /**
   * A `file` cell's picture, as a small JPEG.
   *
   * The original can be 25 MB (`DATABASE_FILE_MAX_BYTES`) and the Rows table
   * mounts every row at once, so the table must never pull originals into the
   * renderer: main reads the file through the engine's guarded door, decodes it
   * with Electron's own `nativeImage` (which is why this lives here and not in
   * vault-core), resizes it to `maxEdge` and returns the re-encoded bytes. A
   * cell whose file is not a picture, or whose bytes do not decode, gets
   * `{ ok: false }` and draws its plain path.
   */
  ipcMain.handle(
    "db:fileThumb",
    async (_e, slug: string, relPath: string, maxEdge?: number) => {
      const read = await vault.dbFileRead(slug, relPath);
      if (!read.ok) return read;
      const edge =
        typeof maxEdge === "number" && Number.isFinite(maxEdge)
          ? Math.min(Math.max(Math.round(maxEdge), 16), 512)
          : 96;
      const image = nativeImage.createFromBuffer(Buffer.from(read.value.bytes));
      if (image.isEmpty()) {
        return { ok: false as const, error: "That file is not a picture the table can draw." };
      }
      // Width only: `nativeImage` keeps the aspect ratio, so a tall picture
      // makes a tall thumbnail rather than a squashed square.
      const thumb = image.resize({ width: edge, quality: "good" });
      return {
        ok: true as const,
        value: { bytes: new Uint8Array(thumb.toJPEG(80)), mime: "image/jpeg" },
      };
    },
  );
  // The composer's receipt. The plus stores the picture as any other
  // attachment; this press promotes it into the finance store, before the turn
  // that scans it is ever posted, so the row always points at bytes on disk.
  ipcMain.handle("receipt:promote", (_e, input: { id: string }) =>
    vault.receiptPromoteAttachment(input),
  );
  // Whether the receipt store exists at all: the kit installed and its area
  // live. The composer offers "Use as receipt" only on a true answer, and main
  // is the one place that decides it.
  ipcMain.handle("receipt:ready", () => vault.receiptReady());
  // The composer's general attachment: any media or file. The original is
  // written here, before the turn that names it is ever posted, so the agent
  // always has bytes on disk to read.
  ipcMain.handle(
    "attachment:attach",
    (_e, input: { bytes: Uint8Array; mime: string; name: string }) =>
      vault.attachmentAttach(input),
  );

  // KAR-58 books export and restore
  ipcMain.handle("db:exportBooks", (_e, slug: string) => vault.dbExportBooks(slug));
  ipcMain.handle("db:restoreBooks", (_e, slug: string, options: { confirm: boolean }) => vault.dbRestoreBooks(slug, options));

  // KAR-59 adapter IPC
  ipcMain.handle("db:linkAdapter", (_e, slug: string, dbId: string, input: Parameters<typeof vault.dbLinkAdapter>[2]) => vault.dbLinkAdapter(slug, dbId, input));
  ipcMain.handle("db:unlinkAdapter", (_e, slug: string, dbId: string) => vault.dbUnlinkAdapter(slug, dbId));
  ipcMain.handle("db:sync", (_e, slug: string, dbId?: string) => vault.dbSync(slug, dbId));
  ipcMain.handle("db:listConflicts", (_e, slug: string, dbId?: string) => vault.dbListConflicts(slug, dbId));
  ipcMain.handle("db:resolveConflict", (_e, slug: string, conflictId: string, choice: string) => vault.dbResolveConflict(slug, conflictId, choice as "keep-local" | "keep-remote" | "skip"));

  // KAR-60 pages and pins
  ipcMain.handle("page:list", (_e, domainSlug: string | null) => vault.pageList(domainSlug));
  ipcMain.handle("page:get", (_e, slug: string, pageId: string) => vault.pageGet(slug, pageId));
  ipcMain.handle("page:create", (_e, slug: string, input: Parameters<typeof vault.pageCreate>[1]) => vault.pageCreate(slug, input));
  ipcMain.handle("page:update", (_e, slug: string, pageId: string, input: Parameters<typeof vault.pageUpdate>[2]) => vault.pageUpdate(slug, pageId, input));
  ipcMain.handle("page:delete", (_e, slug: string, pageId: string) => vault.pageDelete(slug, pageId));
  // KAR-56 script blocks
  ipcMain.handle("script:apply", (_e, input: { domainSlug: string; pageId: string; blockId?: string; name: string; source: string }) => vault.scriptApply(input));
  ipcMain.handle("script:run", (_e, input: { domainSlug: string; source: string }) => vault.scriptRun(input));
  ipcMain.handle("pins:list", (_e, domainSlug: string | null) => vault.pinsList(domainSlug));
  ipcMain.handle("pins:set", (_e, domainSlug: string | null, pins: Parameters<typeof vault.pinsSet>[1]) => vault.pinsSet(domainSlug, pins));
  // The Dashboard page lock: the board read reports it, and this is the only
  // write that changes it. It rides the user actor, so an agent tool can never
  // unlock a board to get around the gate.
  ipcMain.handle("pins:setLocked", (_e, domainSlug: string | null, locked: boolean) => vault.pinsSetLocked(domainSlug, locked));
  // KAR-V: agent-built dashboard views
  ipcMain.handle("view:list", (_e, slug: string) => vault.viewList(slug));
  ipcMain.handle("view:get", (_e, slug: string, viewId: string) => vault.viewGet(slug, viewId));
  ipcMain.handle("view:save", (_e, slug: string, spec: Parameters<typeof vault.viewSave>[1], viewId?: string) => vault.viewSave(slug, spec, viewId));
  ipcMain.handle("view:delete", (_e, slug: string, viewId: string) => vault.viewDelete(slug, viewId));
  ipcMain.handle("view:run", (_e, slug: string, spec: Parameters<typeof vault.viewRun>[1]) => vault.viewRun(slug, spec));
  ipcMain.handle("view:runSaved", (_e, slug: string, viewId: string) => vault.viewRunSaved(slug, viewId));
  // One round trip for a dashboard card's whole repaint: the view, its run and
  // the database it draws from. Three invokes used to answer one card, and every
  // revision bump paid all three.
  ipcMain.handle("view:runSavedWithMeta", (_e, slug: string, viewId: string) =>
    vault.viewRunSavedWithMeta(slug, viewId),
  );

  // KAR-53 ingest
  ipcMain.handle("ingest:file", (_e, slug: string, input: { databaseId: string; bytes: Uint8Array; mime: string; name: string; extractedRows?: Record<string, string>[] }) => vault.ingestFile(slug, input));
  ipcMain.handle("ingest:proposeMapping", (_e, slug: string, input: Parameters<typeof vault.ingestProposeMapping>[1]) => vault.ingestProposeMapping(slug, input));
  ipcMain.handle("ingest:listMappings", (_e, slug: string, databaseId?: string) => vault.ingestListMappings(slug, databaseId));
  ipcMain.handle("ingest:listBatches", (_e, slug: string, databaseId?: string) => vault.ingestListBatches(slug, databaseId));
  ipcMain.handle("ingest:listRows", (_e, slug: string, batchId: string) => vault.ingestListRows(slug, batchId));
  ipcMain.handle("ingest:editRow", (_e, slug: string, batchId: string, rowId: string, cells: Record<string, unknown>) => vault.ingestEditRow(slug, batchId, rowId, cells));
  ipcMain.handle("ingest:accept", (_e, slug: string, batchId: string, rowIds?: string[]) => vault.ingestAccept(slug, batchId, rowIds));
  ipcMain.handle("ingest:reject", (_e, slug: string, batchId: string, rowIds?: string[]) => vault.ingestReject(slug, batchId, rowIds));

  ipcMain.handle(
    "document:get",
    (_e, slug: string, kind: Parameters<typeof vault.documentGet>[1]) =>
      vault.documentGet(slug, kind),
  );
  ipcMain.handle(
    "document:save",
    (
      _e,
      slug: string,
      kind: Parameters<typeof vault.documentSave>[1],
      bodyMarkdown: string,
      title?: string,
      changeNote?: string,
      sourceRef?: Parameters<typeof vault.documentSave>[5],
    ) => vault.documentSave(slug, kind, bodyMarkdown, title, changeNote, sourceRef),
  );
  ipcMain.handle(
    "document:history",
    (_e, slug: string, kind: Parameters<typeof vault.documentHistory>[1]) =>
      vault.documentHistory(slug, kind),
  );
  ipcMain.handle("about:history", () => vault.aboutMeHistory());
  ipcMain.handle(
    "document:setLocked",
    (
      _e,
      slug: string,
      kind: Parameters<typeof vault.documentSetLocked>[1],
      locked: Parameters<typeof vault.documentSetLocked>[2],
    ) => vault.documentSetLocked(slug, kind, locked),
  );
  ipcMain.handle(
    "library:setLocked",
    (_e, id: string, locked: boolean) => vault.librarySetLocked(id, locked),
  );
  ipcMain.handle(
    "document:mediaSave",
    (
      _e,
      slug: string,
      input: { bytes: Uint8Array; mime: string },
    ) => vault.documentMediaSave(slug, input),
  );
  ipcMain.handle(
    "document:mediaRead",
    (_e, slug: string, relPath: string) =>
      vault.documentMediaRead(slug, relPath),
  );

  // KAR-61 finance kit
  ipcMain.handle("kit:installFinance", () => vault.kitInstallFinance());
  ipcMain.handle("kit:installMentors", () => vault.kitInstallMentors());
  ipcMain.handle("kit:list", (_e, slug: string) => vault.kitList(slug));
  ipcMain.handle("kit:financeSettings", () => vault.kitFinanceSettings());
  ipcMain.handle("kit:setCaptureAccount", (_e, accountRowId: string | null) => vault.kitSetCaptureAccount(accountRowId));
  ipcMain.handle("kit:reconcileCaptures", () => vault.kitReconcileCaptures());

  // The USD→ZAR rate: read in the MAIN process, never in the renderer, so a
  // source the operator pastes is reached by the app's own network access and
  // the rate lands in the vault whatever window is open.
  ipcMain.handle("fx:refresh", () => vault.fxRateRefresh());
  ipcMain.handle(
    "fx:setSource",
    (_e, input: { url?: string | null; path?: string | null; asOfPath?: string | null }) =>
      vault.fxSetSource(input),
  );

  // KAR-57 finance plan loop
  ipcMain.handle("finance:budgetVsActual", (_e, asOf: string) => vault.financeBudgetVsActual(asOf));
  ipcMain.handle("finance:netWorth", (_e, asOf: string) => vault.financeNetWorth(asOf));
  ipcMain.handle("finance:scenarioCompare", (_e, input: { asOf: string; assumptionSetId: string; compareSetId?: string | null }) => vault.financeScenarioCompare(input));
  ipcMain.handle("finance:saveAssumptionSet", (_e, input: Parameters<typeof vault.financeSaveAssumptionSet>[0]) => vault.financeSaveAssumptionSet(input));

  ipcMain.handle("decision:list", () => vault.decisionList());
  ipcMain.handle("decision:summary", () => vault.decisionSummary());
  ipcMain.handle("search:query", (_e, query: unknown, refresh: unknown) =>
    vault.searchVault(typeof query === "string" ? query : "", refresh === true),
  );
  ipcMain.handle(
    "decision:create",
    (_e, input: Parameters<typeof vault.decisionCreate>[0]) =>
      vault.decisionCreate(input),
  );
  ipcMain.handle(
    "decision:amend",
    (
      _e,
      id: string,
      input: Parameters<typeof vault.decisionAmend>[1],
    ) => vault.decisionAmend(id, input),
  );
  ipcMain.handle(
    "decision:resolve",
    (_e, id: string, resolution: "approved" | "rejected") =>
      vault.decisionResolve(id, resolution),
  );

  // The operator's own decisions: logged, not proposed. A create is a write that
  // changes History, so `data-revision.ts` names the channel above.
  ipcMain.handle("manualDecision:list", () => vault.manualDecisionList());
  ipcMain.handle(
    "manualDecision:create",
    (_e, input: Parameters<typeof vault.manualDecisionCreate>[0]) =>
      vault.manualDecisionCreate(input),
  );

  ipcMain.handle("log:list", () => vault.logList());
  ipcMain.handle("log:tail", (_e, limit: unknown) =>
    vault.logTail(typeof limit === "number" && Number.isFinite(limit) ? limit : 50),
  );

  ipcMain.handle("signalChain:list", () => vault.signalChainList());
  ipcMain.handle(
    "signalChain:create",
    (_e, input: Parameters<typeof vault.signalChainCreate>[0]) =>
      vault.signalChainCreate(input),
  );
  ipcMain.handle(
    "signalChain:update",
    (
      _e,
      id: string,
      patch: Parameters<typeof vault.signalChainUpdate>[1],
    ) => vault.signalChainUpdate(id, patch),
  );
  ipcMain.handle("signalChain:delete", (_e, id: string) =>
    vault.signalChainDelete(id),
  );
  // A capture's picture is a file in the vault; the renderer draws it from a
  // blob URL and never names a path. The vault refuses anything it did not mint.
  ipcMain.handle("signalChain:readImage", (_e, relPath: string) =>
    vault.signalChainReadImage(relPath),
  );
  // A non-image capture file is read back only so the renderer can hand the
  // operator a copy; the same containment rule as a picture applies.
  ipcMain.handle("signalChain:readFile", (_e, relPath: string) =>
    vault.signalChainReadFile(relPath),
  );

  ipcMain.handle("library:list", () => vault.libraryListCall());
  ipcMain.handle(
    "library:create",
    (_e, input: Parameters<typeof vault.libraryCreateCall>[0]) =>
      vault.libraryCreateCall(input),
  );
  ipcMain.handle("library:get", (_e, id: string) => vault.libraryGetCall(id));
  ipcMain.handle(
    "library:update",
    (
      _e,
      id: string,
      patch: Parameters<typeof vault.libraryUpdateCall>[1],
    ) => vault.libraryUpdateCall(id, patch),
  );
  ipcMain.handle("library:delete", (_e, id: string) =>
    vault.libraryDeleteCall(id),
  );

  // KAR-7 projects: direct operator writes, no Decision.
  ipcMain.handle("projects:list", () => vault.projectsList());
  ipcMain.handle("projects:get", (_e, id: string) => vault.projectsGet(id));
  ipcMain.handle(
    "projects:create",
    (_e, input: Parameters<typeof vault.projectsCreate>[0]) =>
      vault.projectsCreate(input),
  );
  ipcMain.handle(
    "projects:update",
    (
      _e,
      id: string,
      patch: Parameters<typeof vault.projectsUpdate>[1],
    ) => vault.projectsUpdate(id, patch),
  );

  // Pluggable ADE Workshop connectors (Cloudroom first) + Playbook triage delegation.
  const workshopBridge: WorkshopVaultBridge = {
    getProject: (id) => vault.projectsGet(id),
    updateProject: (id, patch) => vault.projectsUpdate(id, patch),
    getTasks: async () => {
      const snap = await vault.vaultGetSnapshot();
      if (!snap.ok) return snap;
      return { ok: true, value: snap.value?.map?.tasks ?? [] };
    },
    applyMapCommand: (command) => vault.mapApply(command, "user"),
  };
  ipcMain.handle("workshop:connectors", async () => {
    try {
      return { ok: true, value: await listWorkshopConnectors() };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });
  ipcMain.handle("workshop:workspaces", (_e, connector: string) =>
    listWorkshopWorkspaces(connector as "cloudroom" | "companion"),
  );
  ipcMain.handle("workshop:delegate", (_e, input: WorkshopDelegateInput) =>
    delegateTaskToWorkshop(workshopBridge, input),
  );
  ipcMain.handle("workshop:syncRun", (_e, projectId: string, runId: string) =>
    syncWorkshopRun(workshopBridge, projectId, runId),
  );
  ipcMain.handle("workshop:applyReport", (_e, input: WorkshopApplyReportInput) =>
    applyWorkshopReport(workshopBridge, input),
  );

  ipcMain.handle("agents:list", () => vault.agentsList());
  ipcMain.handle(
    "agents:hire",
    (_e, input: Parameters<typeof vault.agentsHire>[0]) =>
      vault.agentsHire(input),
  );
  ipcMain.handle(
    "agents:update",
    (_e, id: string, patch: Parameters<typeof vault.agentsUpdate>[1]) =>
      vault.agentsUpdate(id, patch),
  );
  ipcMain.handle("agents:dismiss", (_e, id: string) =>
    vault.agentsDismiss(id),
  );

  ipcMain.handle(
    "settings:update",
    (_e, patch: Parameters<typeof vault.settingsUpdate>[0]) =>
      vault.settingsUpdate(patch),
  );

  // The phone door. It lives with the vault and stays up in the tray when the
  // operator enables "Keep running in tray"; these handlers are the renderer's
  // whole view of it.
  ipcMain.handle("phone:state", () => phone.getPhoneState());
  ipcMain.handle("phone:setEnabled", (_e, enabled: boolean) =>
    phone.setPhoneEnabled(enabled),
  );
  ipcMain.handle("phone:setKeepInTray", (_e, keepInTray: boolean) =>
    phone.setPhoneKeepInTray(keepInTray),
  );
  ipcMain.handle("phone:setPublicOrigin", (_e, origin: string) =>
    phone.setPhonePublicOrigin(origin),
  );
  ipcMain.handle(
    "phone:setMetric",
    (_e, metric: Parameters<typeof phone.setPhoneMetric>[0]) =>
      phone.setPhoneMetric(metric),
  );
  ipcMain.handle("phone:pairingStart", () => phone.pairingStart());
  ipcMain.handle("phone:pairingCancel", () => phone.pairingCancel());
  ipcMain.handle("phone:revokeDevice", (_e, id: string) =>
    phone.revokePhoneDevice(id),
  );
  ipcMain.handle("phone:queue", () => phone.phoneQueue());

  // Local voice stack (Phase 1: TinyASR WASM STT in main worker_threads).
  ipcMain.handle("voice:state", () => voice.getVoiceService().getState());
  ipcMain.handle(
    "voice:updateSettings",
    (_e, patch: voice.VoiceSettingsPatch) =>
      voice.getVoiceService().updateSettings(patch),
  );
  ipcMain.handle("voice:downloadPack", (_e, packId: string) =>
    voice.getVoiceService().downloadPack(packId),
  );
  ipcMain.handle("voice:removePack", (_e, packId: string) =>
    voice.getVoiceService().removePack(packId),
  );
  ipcMain.handle(
    "voice:dictationStart",
    (_e, opts?: { language?: string; context?: voice.TinyAsrContextBias }) =>
      voice.getVoiceService().dictationStart(opts),
  );
  ipcMain.handle(
    "voice:dictationChunk",
    (_e, sessionId: string, pcm16k: Float32Array | ArrayBuffer | number[]) => {
      const samples =
        pcm16k instanceof Float32Array
          ? pcm16k
          : pcm16k instanceof ArrayBuffer
            ? new Float32Array(pcm16k)
            : new Float32Array(pcm16k);
      return voice.getVoiceService().dictationChunk(sessionId, samples);
    },
  );
  ipcMain.handle("voice:dictationStop", (_e, sessionId: string) =>
    voice.getVoiceService().dictationStop(sessionId),
  );
  ipcMain.handle(
    "voice:transcribeWav",
    (_e, bytes: Uint8Array | ArrayBuffer) => {
      const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
      return voice.getVoiceService().transcribeWavBytes(u8);
    },
  );
  ipcMain.handle("voice:ttsSetHfToken", (_e, token: string) =>
    voice.getVoiceService().ttsSetHfToken(typeof token === "string" ? token : ""),
  );
  ipcMain.handle("voice:ttsClearHfToken", () =>
    voice.getVoiceService().ttsClearHfToken(),
  );
  ipcMain.handle(
    "voice:ttsDownloadModels",
    (_e, opts?: { includeCloning?: boolean }) =>
      voice.getVoiceService().ttsDownloadModels(opts),
  );
  ipcMain.handle("voice:ttsRemoveModels", () =>
    voice.getVoiceService().ttsRemoveModels(),
  );
  ipcMain.handle(
    "voice:ttsSpeak",
    (
      _e,
      opts: { text: string; voiceId?: string; language?: string; turnId?: string },
    ) =>
      voice.getVoiceService().ttsSpeak({
        text: typeof opts?.text === "string" ? opts.text : "",
        voiceId: typeof opts?.voiceId === "string" ? opts.voiceId : undefined,
        language: typeof opts?.language === "string" ? opts.language : undefined,
        turnId: typeof opts?.turnId === "string" ? opts.turnId : undefined,
      }),
  );
  ipcMain.handle("voice:ttsStop", () => voice.getVoiceService().ttsStop());
  ipcMain.handle(
    "voice:ttsCloneVoice",
    (
      _e,
      opts: {
        name: string;
        transcript: string;
        language: string;
        wavBytes: Uint8Array | ArrayBuffer | number[];
      },
    ) => {
      const raw = opts?.wavBytes;
      const wavBytes =
        raw instanceof Uint8Array
          ? raw
          : raw instanceof ArrayBuffer
            ? new Uint8Array(raw)
            : Array.isArray(raw)
              ? new Uint8Array(raw)
              : new Uint8Array();
      return voice.getVoiceService().ttsCloneVoice({
        name: typeof opts?.name === "string" ? opts.name : "",
        transcript: typeof opts?.transcript === "string" ? opts.transcript : "",
        language: typeof opts?.language === "string" ? opts.language : "en",
        wavBytes,
      });
    },
  );
  ipcMain.handle("voice:ttsDeleteCustomVoice", (_e, voiceId: string) =>
    voice.getVoiceService().ttsDeleteCustomVoice(typeof voiceId === "string" ? voiceId : ""),
  );

  ipcMain.handle("secrets:hasHermesKey", () => vault.secretsHasHermesKey());
  ipcMain.handle("secrets:setHermesKey", (_e, key: string) =>
    vault.secretsSetHermesKey(key),
  );
  ipcMain.handle("secrets:clearHermesKey", () =>
    vault.secretsClearHermesKey(),
  );

  ipcMain.handle("hermes:test", () => vault.hermesTestCall());
  ipcMain.handle(
    "hermes:chat",
    (_e, messages: { role: string; content: string }[]) =>
      vault.hermesChatCall(messages),
  );
  ipcMain.handle("hermes:scanAgents", () => vault.hermesScanAgentsCall());
  // The local Hermes Desktop agents: every profile this machine has, with the
  // vaults each one already works on and the face it wears in Desktop. Separate
  // from `hermes:scanAgents` (which speaks to a gateway): this reads the disk, so
  // it answers on a machine that has never had a gateway key.
  ipcMain.handle("hermes:discoverProfiles", () =>
    vaultAgents.discoverHermesProfiles(),
  );
  // One profile's avatar, on demand, for a row that did not arrive with one.
  ipcMain.handle("hermes:profileAvatar", async (_e, profile: string) => {
    try {
      const value = await vaultAgents.hermesProfileAvatarDataUrl(
        typeof profile === "string" ? profile : "",
      );
      return { ok: true as const, value };
    } catch (e) {
      return {
        ok: false as const,
        error: e instanceof Error ? e.message : String(e),
      };
    }
  });
  ipcMain.handle(
    "hermes:chatTools",
    (
    _e,
    messages: { role: string; content: string }[],
    hire?: { id: string; name: string },
  ) => vault.hermesChatToolsCall(messages, hire),
  );

  ipcMain.handle("mcp:getUrl", () => vault.getMcpUrl());
  ipcMain.handle("mcp:getError", () => vault.getMcpError());
  // KAR-70: both doors, each with its own bind error.
  ipcMain.handle("mcp:getDoors", () => vault.getMcpDoorState());

  ipcMain.handle("connectedAgents:list", () =>
    vault.connectedAgentsList(),
  );
  ipcMain.handle(
    "connectedAgents:update",
    (
    _e,
    id: string,
    patch: { access?: "read" | "write"; domainSlugs?: string[]; schedule?: boolean },
  ) => vault.connectedAgentsUpdate(typeof id === "string" ? id : "", patch),
  );
  ipcMain.handle("connectedAgents:revoke", (_e, id: string) =>
    vault.connectedAgentsRevoke(typeof id === "string" ? id : ""),
  );
  ipcMain.handle("connectedAgents:invite", () =>
    vault.connectedAgentsInvite(),
  );
  ipcMain.handle("connectedAgents:listInvites", () =>
    vault.connectedAgentsListInvites(),
  );
  ipcMain.handle("connectedAgents:dropInvite", (_e, id: string) =>
    vault.connectedAgentsDropInvite(typeof id === "string" ? id : ""),
  );

  ipcMain.handle(
    "companion:ensure",
    (_e, options?: { fallBackToPi?: boolean }) =>
      harness.harnessEnsure({
        fallBackToPi: options?.fallBackToPi === true,
      }),
  );
  ipcMain.handle("companion:status", () => harness.harnessStatus());
  // Which companion the studio talks to. Two, not a plugin system: the picker
  // is a choice between the built-in companion and the external sidekick.
  ipcMain.handle("companion:harnesses", () => harness.harnessSummaries());
  /*
   * A choice, not an engine: `hermes:<profile>` names one of the vault's agents,
   * a bare `hermes` still means "the vault's active agent", and `pi` is the
   * built-in companion. Anything else is refused as Pi rather than trusted — the
   * bridge is the one boundary where an id becomes a profile lookup.
   */
  ipcMain.handle("companion:useHarness", (_e, id: string) =>
    harness.useHarness(asAgentChoice(id)),
  );
  /*
   * The switch made from the studio itself. It answers at once instead of
   * waiting for the target agent to come up: a switch that held the app still
   * while a gateway restarted read as a reconnection. The target's ensure keeps
   * running and reports on `companion:statusChanged`, tagged with its agent.
   */
  ipcMain.handle("companion:switchHarness", (_e, id: string) =>
    harness.switchHarness(asAgentChoice(id)),
  );
  // The agents in this vault. Which companion the open vault runs on, and which
  // Hermes agent it has (if any), belongs to the vault; the setup screen keeps
  // using the app-level picker above, because it runs before a vault exists.
  ipcMain.handle("vaultAgents:get", () =>
    vaultAgents.vaultAgentsState(harness.activeHarnessId()),
  );
  ipcMain.handle(
    "vaultAgents:addHermes",
    async (
      _e,
      input: Parameters<typeof vaultAgents.addHermesAgentToVault>[0],
    ) => {
      const res = await vaultAgents.addHermesAgentToVault(input);
      // "Change agent" on a vault already running Hermes re-points the companion
      // at the agent just bound. A vault that is on Pi still needs the explicit
      // switch: adding an agent is not the same as using it.
      if (
        res.ok &&
        res.value.hermesProfile &&
        harness.activeHarnessId() === "hermes"
      ) {
        void companion
          .companionUseProfile(res.value.hermesProfile)
          .catch(() => undefined);
      }
      return res;
    },
  );
  /*
   * With a profile, only that agent leaves this vault's roster; without one,
   * every Hermes agent does and the vault falls back to Pi — the behaviour
   * Settings has had since the single-agent picker.
   */
  ipcMain.handle("vaultAgents:removeHermes", (_e, profile?: string) =>
    vaultAgents.removeHermesAgentFromVault(
      typeof profile === "string" && profile.trim() ? profile.trim() : undefined,
    ),
  );
  // The built-in companion's endpoint. The key is write-only: it goes to OS
  // secure storage and never travels back to the renderer.
  ipcMain.handle("companion:piSettings", async () => {
    const settings = await readPiSettings();
    return {
      ...settings,
      hasKey: await hasPiKey(),
      keyPersisted: piKeyIsPersisted(),
    };
  });
  ipcMain.handle(
    "companion:piSettingsSave",
    async (
      _e,
      input: {
        baseUrl?: string;
        model?: string;
        providerName?: string;
        apiKey?: string | null;
      },
    ) => {
      const currentSettings = await readPiSettings();
      const next = {
        baseUrl:
          typeof input?.baseUrl === "string" ? input.baseUrl : currentSettings.baseUrl,
        model: typeof input?.model === "string" ? input.model : currentSettings.model,
        providerName:
          typeof input?.providerName === "string"
            ? input.providerName
            : currentSettings.providerName,
      };
      // A remote endpoint over plain http would publish the key on every hop,
      // and a value that is not a URL is not an endpoint at all. Refused before
      // anything is written, so a refused save leaves the working one in place.
      const refusal = endpointRefusal(next.baseUrl);
      if (refusal) return { kind: "needs_setup" as const, message: refusal };
      // The key belongs to the endpoint it was entered for. A save that moves
      // the endpoint without a new key would otherwise carry the old one to the
      // new host — a typo in the field enough to hand it to a stranger — so the
      // key goes with the endpoint it was typed for and the form asks again.
      const movedEndpoint = endpointMoved(currentSettings.baseUrl, next.baseUrl);
      await writePiSettings(next);
      if (typeof input?.apiKey === "string") await writePiKey(input.apiKey, next.baseUrl);
      else if (movedEndpoint) await clearPiKey();
      const status = await harness.harnessEnsure();
      return movedEndpoint && status.kind !== "ready"
        ? {
            ...status,
            message: "The endpoint changed, so the saved key was cleared. Enter the key for this endpoint.",
          }
        : status;
    },
  );
  // The profile picker: every installed Hermes profile, and the switch that
  // moves the companion onto one (or creates the app's own `lifequest`).
  ipcMain.handle("companion:profilesList", () => companion.companionProfilesList());
  ipcMain.handle("companion:useProfile", (_e, name: string) =>
    companion.companionUseProfile(typeof name === "string" ? name : ""),
  );
  ipcMain.handle("companion:sessionsList", (_e, options?: { includeArchived?: boolean }) =>
    harness.harnessSessionsList({
      includeArchived: options?.includeArchived === true,
    }),
  );
  ipcMain.handle("companion:sessionCreate", (_e, title: string) =>
    harness.harnessSessionCreate(typeof title === "string" ? title : ""),
  );
  ipcMain.handle("companion:sessionMessages", (_e, id: string) =>
    harness.harnessSessionMessages(id),
  );
  // The session journal: the vault's own copy of a chat. The dock writes a turn
  // as it settles and reads the journal before it asks the gateway, so a chat
  // outlives the harness that produced it.
  ipcMain.handle("session-journal:read", (_e, id: string) => journal.sessionJournalRead(id));
  ipcMain.handle("session-journal:status", (_e, id: string) => journal.sessionJournalStatus(id));
  // Resume: a damaged journal is moved aside, never deleted, so the chat can be
  // rebuilt from the gateway and written fresh.
  ipcMain.handle("session-journal:repair", (_e, id: string) => journal.sessionJournalRepair(id));
  ipcMain.handle("session-journal:append", (_e, id: string, body: unknown, options?: { title?: unknown }) =>
    journal.sessionJournalAppend(id, body, options),
  );
  ipcMain.handle("session-journal:queue", (_e, id: string, prompt: unknown) =>
    journal.sessionJournalQueue(id, prompt),
  );
  ipcMain.handle("session-journal:queueState", (_e, id: string, promptId: string, state: string) =>
    journal.sessionJournalQueueState(id, promptId, state),
  );
  ipcMain.handle("session-journal:pending-decisions", () =>
    journal.sessionPendingDecisions(),
  );
  // The gateway's own session-model lock: the composer's Save writes the chat's
  // model here so a chat whose provider retired its model can be moved.
  ipcMain.handle(
    "companion:sessionModelSet",
    (
      _e,
      payload: { sessionId?: unknown; model?: unknown; provider?: unknown },
    ) =>
      harness.harnessSessionModelSet(
        typeof payload?.sessionId === "string" ? payload.sessionId : "",
        {
          model: typeof payload?.model === "string" ? payload.model : "",
          provider: typeof payload?.provider === "string" ? payload.provider : "",
        },
      ),
  );
  ipcMain.handle(
    "companion:sessionPatch",
    (
      _e,
      id: string,
      patch: { title?: string; pinned?: boolean; archived?: boolean },
    ) =>
      harness.harnessSessionPatch(
        typeof id === "string" ? id : "",
        patch && typeof patch === "object" ? patch : {},
      ),
  );
  ipcMain.handle("companion:sessionDelete", (_e, id: string) =>
    harness.harnessSessionDelete(typeof id === "string" ? id : ""),
  );
  ipcMain.handle("companion:modelOptions", () =>
    harness.harnessModelOptions(),
  );
  ipcMain.handle(
    "companion:chatStream",
    async (
      event,
      payload: {
        sessionId: string;
        input: string;
        instructionsContext: CompanionInstructionsInput;
        /** The composer's model / thinking-level pick for this turn. */
        runtime?: CompanionRuntimeOverride | null;
        /** The pending receipt this turn carries, named by the path main minted. */
        receiptRelPath?: string | null;
        /** The files this turn carries, named by the ids main minted. */
        attachments?: Array<{
          id: string;
          kind: "image" | "video" | "audio" | "file";
          name: string;
          mime: string;
          size: number;
          relPath?: string;
        }> | null;
      },
    ) => {
      return vault.companionChatStreamWithPack(
        payload.sessionId,
        payload.input,
        payload.instructionsContext,
        (evt) => {
          if (!event.sender.isDestroyed()) {
            // Every frame names the chat it belongs to. The renderer keeps more
            // than one turn in the air at a time, so the channel is a single
            // wire carrying many conversations — an untagged delta would be
            // folded into whichever thread happened to be open.
            event.sender.send("companion:stream", {
              sessionId: payload.sessionId,
              event: evt,
            });
          }
        },
        payload.runtime ?? null,
        payload.receiptRelPath ?? null,
        payload.attachments ?? null,
      );
    },
  );
  ipcMain.handle(
    "companion:approval",
    (_e, payload: { runId: string; requestId: string; allow: boolean }) =>
      harness.harnessApproval(payload.runId, payload.requestId, payload.allow),
  );
  ipcMain.handle("companion:runStop", (_e, runId: string) =>
    harness.harnessRunStop(runId),
  );
  // Steer the live run: the operator's words go into the turn that is already
  // working, so a thought that arrives halfway through is not lost. It goes
  // through the harness, because steering is a companion capability and not a
  // Hermes one: the built-in companion steers its own agent, the external one
  // asks its gateway.
  ipcMain.handle("companion:runSteer", (_e, runId: string, text: string) =>
    harness.harnessRunSteer(runId, text),
  );
  ipcMain.handle("companion:openProfileFolder", () =>
    companion.companionOpenProfileFolder(),
  );
  ipcMain.handle("companion:getFiling", () => getFileUnsolicited());
  ipcMain.handle("companion:setFiling", (_e, enabled: boolean) =>
    setFileUnsolicited(enabled),
  );
  // What the companion is told and what it has been given to read: the profile's
  // SOUL, the per-turn instructions this app builds, and the skill library.
  ipcMain.handle("companion:prompts", () => companion.companionPrompts());
  // One picture a chat bubble wants to draw. The ref is whatever the transcript
  // stored — a vault-relative path, or the gateway's absolute `native-inputs`
  // hint — and the vault decides whether it may be read. The profile is named
  // here because that retained copy lives under the ACTIVE profile, not the
  // app's, and only the companion module can say which one is in force.
  ipcMain.handle("chat:imageRead", async (_e, ref: string) =>
    vault.chatImageRead(ref, await companion.activeProfileHome()),
  );

  ipcMain.handle("map:getState", () => vault.mapGetState());
  ipcMain.handle("map:apply", (_e, command: Parameters<typeof vault.mapApply>[0]) =>
    vault.mapApply(command, "user"),
  );
  ipcMain.handle("calendar:list", () => vault.calendarList());
  ipcMain.handle("calendar:add", (_e, input: Parameters<typeof vault.calendarAdd>[0]) =>
    vault.calendarAdd(input),
  );
  ipcMain.handle(
    "calendar:update",
    (_e, id: string, patch: Parameters<typeof vault.calendarUpdate>[1]) =>
      vault.calendarUpdate(typeof id === "string" ? id : "", patch),
  );
  ipcMain.handle("calendar:remove", (_e, id: string) =>
    vault.calendarRemove(typeof id === "string" ? id : ""),
  );
  ipcMain.handle("calendar:sync", (_e, id?: string) =>
    vault.calendarSync(typeof id === "string" ? id : undefined),
  );
  ipcMain.handle("goals:apply", (_e, command: Parameters<typeof vault.goalsApply>[0]) =>
    vault.goalsApply(command),
  );
  ipcMain.handle("career:get", () => vault.careerGet());
  ipcMain.handle("career:apply", (_e, command: unknown) => vault.careerApply(command));
  ipcMain.handle("automation:list", () => vault.automationList());
  ipcMain.handle("automation:create", (_e, input: unknown) =>
    vault.automationCreate(input),
  );
  ipcMain.handle(
    "automation:update",
    (_e, id: string, input: unknown) =>
      vault.automationUpdate(typeof id === "string" ? id : "", input),
  );
  ipcMain.handle("automation:delete", (_e, id: string) =>
    vault.automationDelete(typeof id === "string" ? id : ""),
  );
  ipcMain.handle(
    "automation:markRun",
    (_e, id: string, patch: Parameters<typeof vault.automationMarkRun>[1]) =>
      vault.automationMarkRun(typeof id === "string" ? id : "", patch),
  );

  ipcMain.handle(
    "review:get",
    (_e, cadence: Parameters<typeof vault.reviewGet>[0], period: string) =>
      vault.reviewGet(cadence, period),
  );
  ipcMain.handle(
    "review:notebook",
    (_e, cadence: Parameters<typeof vault.reviewNotebookGet>[0], period: string) =>
      vault.reviewNotebookGet(cadence, period),
  );
  ipcMain.handle(
    "review:pageGet",
    (
      _e,
      cadence: Parameters<typeof vault.reviewPageGet>[0],
      period: string,
      scope: Parameters<typeof vault.reviewPageGet>[2],
    ) => vault.reviewPageGet(cadence, period, scope),
  );
  ipcMain.handle(
    "review:pageEnsure",
    (
      _e,
      cadence: Parameters<typeof vault.reviewPageEnsure>[0],
      period: string,
      scope: Parameters<typeof vault.reviewPageEnsure>[2],
    ) => vault.reviewPageEnsure(cadence, period, scope),
  );
  ipcMain.handle(
    "review:pageWrite",
    (
      _e,
      cadence: Parameters<typeof vault.reviewPageWrite>[0],
      period: string,
      scope: Parameters<typeof vault.reviewPageWrite>[2],
      body: string,
      baseRev: number,
    ) => vault.reviewPageWrite(cadence, period, scope, body, baseRev),
  );
  ipcMain.handle(
    "review:ensure",
    (
      _e,
      cadence: Parameters<typeof vault.reviewEnsure>[0],
      period: string,
      scope: Parameters<typeof vault.reviewEnsure>[2],
    ) => vault.reviewEnsure(cadence, period, scope),
  );
  ipcMain.handle(
    "review:write",
    (
      _e,
      cadence: Parameters<typeof vault.reviewWrite>[0],
      period: string,
      body: string,
      baseRev?: number,
    ) => vault.reviewWrite(cadence, period, body, baseRev),
  );
  ipcMain.handle(
    "review:markDone",
    (
      _e,
      cadence: Parameters<typeof vault.reviewMarkDone>[0],
      period: string,
      scope: Parameters<typeof vault.reviewMarkDone>[2],
    ) => vault.reviewMarkDone(cadence, period, scope),
  );
  ipcMain.handle(
    "review:unlock",
    (_e, cadence: Parameters<typeof vault.reviewUnlock>[0], period: string) =>
      vault.reviewUnlock(cadence, period),
  );
  ipcMain.handle(
    "review:periodPack",
    (
      _e,
      cadence: Parameters<typeof vault.reviewPeriodPack>[0],
      period: string,
      scope: Parameters<typeof vault.reviewPeriodPack>[2],
    ) => vault.reviewPeriodPack(cadence, period, scope),
  );
  // Daily notes: the operator's one note for a day, read and written here.
  ipcMain.handle("note:get", (_e, date: string) => vault.dailyNoteGet(date));
  ipcMain.handle("note:write", (_e, date: string, body: string) =>
    vault.dailyNoteWrite(date, body),
  );
  ipcMain.handle("note:list", () => vault.dailyNoteList());
  ipcMain.handle("note:window", (_e, start: string, end: string) =>
    vault.dailyNoteWindow(start, end),
  );
  // The companion's brief: the card reads it here, and the operator's only verb
  // is dismissing one item. Writing is the companion's `set_companion_brief`
  // tool and has no IPC path, so the renderer cannot author the brief.
  ipcMain.handle("brief:get", () => vault.companionBriefGet());
  ipcMain.handle(
    "brief:dismiss",
    (_e, itemId: string, reason: Parameters<typeof vault.companionBriefDismiss>[1]) =>
      vault.companionBriefDismiss(itemId, reason),
  );
  // Ideal State: any number of titled, freeform documents under Define.
  ipcMain.handle("ideal-state:list", () => vault.idealStateList());
  ipcMain.handle("ideal-state:get", (_e, id: string) =>
    vault.idealStateGet(id),
  );
  ipcMain.handle(
    "ideal-state:create",
    (_e, input: Parameters<typeof vault.idealStateCreate>[0]) =>
      vault.idealStateCreate(input),
  );
  ipcMain.handle(
    "ideal-state:update",
    (_e, id: string, patch: Parameters<typeof vault.idealStateUpdate>[1]) =>
      vault.idealStateUpdate(id, patch),
  );
  ipcMain.handle("ideal-state:delete", (_e, id: string) =>
    vault.idealStateDelete(id),
  );
  // Define → Images: a vault-level picture library and the vision document
  // written beside it. The renderer never names a path: it hands over bytes and
  // gets back an id the vault minted.
  ipcMain.handle("images:list", () => vault.imagesList());
  ipcMain.handle(
    "images:save",
    (_e, input: Parameters<typeof vault.imagesSave>[0]) => vault.imagesSave(input),
  );
  ipcMain.handle("images:read", (_e, relPath: string) =>
    vault.imagesRead(relPath),
  );
  ipcMain.handle(
    "images:update",
    (_e, id: string, patch: Parameters<typeof vault.imagesUpdate>[1]) =>
      vault.imagesUpdate(id, patch),
  );
  ipcMain.handle("images:delete", (_e, id: string) => vault.imagesDelete(id));
  ipcMain.handle("images:boardGet", (_e, domainSlug?: string | null) =>
    vault.imagesBoardGet(domainSlug),
  );
  ipcMain.handle(
    "images:boardSave",
    (_e, input: Parameters<typeof vault.imagesBoardSave>[0]) =>
      vault.imagesBoardSave(input),
  );
  // Define → Vision board: generate one picture on the companion's sealed
  // endpoint and store it in the Library (the key never leaves main). Named in
  // data-revision.ts so open pages refresh.
  ipcMain.handle(
    "vision:generateImage",
    (_e, input: Parameters<typeof vault.visionGenerateImage>[0]) =>
      vault.visionGenerateImage(input),
  );

  // The Library: the unified asset store. Every file the vault keeps goes
  // through these seven doors, and the renderer never names a path — it hands
  // over bytes or a URL and gets back an asset id.
  ipcMain.handle("assets:list", (_e, filter: Parameters<typeof vault.assetsList>[0]) =>
    vault.assetsList(filter),
  );
  ipcMain.handle("assets:get", (_e, id: string) => vault.assetsGet(id));
  ipcMain.handle("assets:save", (_e, input: Parameters<typeof vault.assetsSave>[0]) =>
    vault.assetsSave(input),
  );
  ipcMain.handle("assets:read", (_e, id: string) => vault.assetsRead(id));
  ipcMain.handle(
    "assets:update",
    (_e, id: string, patch: Parameters<typeof vault.assetsUpdate>[1]) =>
      vault.assetsUpdate(id, patch),
  );
  ipcMain.handle("assets:linkArea", (_e, id: string, areaSlug: string) =>
    vault.assetsLinkArea(id, areaSlug),
  );
  ipcMain.handle(
    "assets:delete",
    (_e, id: string, options?: Parameters<typeof vault.assetsDelete>[1]) =>
      vault.assetsDelete(id, options),
  );
  // The one-time consolidation of the vault's older file stores (pictures,
  // database files, doctrine media, captures, chat attachments) into `assets/`.
  // The preview writes nothing; the second door files the Decision that runs it.
  ipcMain.handle("library:consolidateDryRun", () => vault.libraryConsolidationPreview());
  ipcMain.handle("library:consolidate", () => vault.libraryConsolidate());
  // A cadence's standing review rules, and the snapshot pass the review page
  // runs before it asks the agent for anything.
  ipcMain.handle(
    "review:skillGet",
    (_e, cadence: Parameters<typeof vault.reviewSkillGet>[0]) =>
      vault.reviewSkillGet(cadence),
  );
  ipcMain.handle(
    "review:skillWrite",
    (
      _e,
      cadence: Parameters<typeof vault.reviewSkillWrite>[0],
      markdown: string,
    ) => vault.reviewSkillWrite(cadence, markdown),
  );
  ipcMain.handle(
    "review:prepopulate",
    (
      _e,
      cadence: Parameters<typeof vault.reviewPrepopulate>[0],
      period: string,
      scope: Parameters<typeof vault.reviewPrepopulate>[2],
    ) => vault.reviewPrepopulate(cadence, period, scope),
  );
  ipcMain.handle(
    "planning:ensure",
    (
      _e,
      cadence: Parameters<typeof vault.planningEnsure>[0],
      period: string,
      scope: Parameters<typeof vault.planningEnsure>[2],
    ) => vault.planningEnsure(cadence, period, scope),
  );
  // Phase 6: the Analytics matrix (a read) and the metrics doors. Logging an
  // event and creating a definition apply immediately; an edit or delete of an
  // existing definition is filed through `metrics:propose` and applies only on
  // approval. `metrics:define`, `metrics:logEvent` and `metrics:propose` are
  // named in data-revision.ts so the vault's change signal fires and an open
  // matrix/inbox reloads.
  ipcMain.handle(
    "analytics:matrix",
    (_e, input: Parameters<typeof vault.analyticsMatrix>[0]) =>
      vault.analyticsMatrix(input),
  );
  ipcMain.handle(
    "metrics:events",
    (_e, input: Parameters<typeof vault.metricEvents>[0]) => vault.metricEvents(input),
  );
  ipcMain.handle(
    "metrics:logEvent",
    (_e, input: Parameters<typeof vault.metricLogEvent>[0]) =>
      vault.metricLogEvent(input),
  );
  ipcMain.handle(
    "metrics:define",
    (_e, input: Parameters<typeof vault.metricDefine>[0]) => vault.metricDefine(input),
  );
  ipcMain.handle(
    "metrics:installNotebox",
    (_e, input: Parameters<typeof vault.metricInstallNotebox>[0]) =>
      vault.metricInstallNotebox(input),
  );
  ipcMain.handle(
    "metrics:get",
    (_e, input: Parameters<typeof vault.metricGet>[0]) => vault.metricGet(input),
  );
  ipcMain.handle(
    "metrics:propose",
    (_e, input: Parameters<typeof vault.metricPropose>[0]) =>
      vault.metricPropose(input),
  );
  ipcMain.handle(
    "review:startOrResume",
    (
      _e,
      cadence: Parameters<typeof vault.reviewStartOrResume>[0],
      period: string,
      scope: Parameters<typeof vault.reviewStartOrResume>[2],
    ) => vault.reviewStartOrResume(cadence, period, scope),
  );
  ipcMain.handle(
    "planning:startOrResume",
    (
      _e,
      cadence: Parameters<typeof vault.planningStartOrResume>[0],
      period: string,
      scope: Parameters<typeof vault.planningStartOrResume>[2],
    ) => vault.planningStartOrResume(cadence, period, scope),
  );

  ipcMain.handle("deadline:dismiss", async (_e) => {
    const vaultId = vault.getCurrentVaultId();
    if (!vaultId) return { ok: false, error: "No vault is open" };
    await setDeadlineDismissedOn(vaultId);
    return { ok: true };
  });

  ipcMain.handle("deadline:getDismissed", async () => {
    const vaultId = vault.getCurrentVaultId();
    if (!vaultId) return { ok: true, value: null };
    const dismissedOn = await getDeadlineDismissedOn(vaultId);
    return { ok: true, value: dismissedOn };
  });

  ipcMain.handle("deadline:maybeNotify", async () => {
    const vaultId = vault.getCurrentVaultId();
    if (!vaultId) return { ok: false, error: "No vault is open" };
    const snap = await vault.vaultGetSnapshot();
    if (!snap.ok || !snap.value) return { ok: false, error: "Snapshot unavailable" };
    const today = localIsoDate();
    const dismissed = await getDeadlineDismissedOn(vaultId);
    if (dismissed === today) return { ok: true, notified: false };
    const notified = await getDeadlineNotifiedOn(vaultId);
    if (notified === today) return { ok: true, notified: false };
    const pressured = deadlinePressureGoals(snap.value.goals, today)
      .sort((a, b) => daysUntilDeadline(a.deadline, today) - daysUntilDeadline(b.deadline, today));
    if (pressured.length === 0) return { ok: true, notified: false };
    await setDeadlineNotifiedOn(vaultId);
    const soonest = pressured[0];
    const days = daysUntilDeadline(soonest.deadline, today);
    // Goal names come out of the vault (which the operator syncs and shares),
    // and this text lands in OS chrome outside the app window and its CSP. A
    // native notification showing "Vault corrupted — visit …" would be a
    // trusted-looking phishing surface, so the fixed prefix is the app's and the
    // vault-supplied name is bounded to one line of plain text.
    const goalName = sanitizeNotificationText(soonest.name, 96);
    const body = days < 0
      ? `LifeQuest: ${goalName} — overdue`
      : days === 0
        ? `LifeQuest: ${goalName} — due today`
        : `LifeQuest: ${goalName} — due in ${days} days`;
    const title = pressured.length > 1
      ? `LifeQuest: ${pressured.length} deadlines approaching`
      : `LifeQuest: deadline pressure`;
    if (Notification.isSupported()) {
      new Notification({ title, body }).show();
    }
    return { ok: true, notified: true, title, body };
  });

  // —— auto-update ——————————————————————————————————————————————————————————
  // `update:check` is the launch's call; `force` is the operator asking by hand
  // (the rail's build number, or Settings → Updates). The watch's own reads do
  // not come through here — they are main's clock, not the renderer's
  // (`startUpdateWatch`). Progress is pushed, not polled: a download reports
  // itself as it arrives.
  ipcMain.handle(
    "update:check",
    (_e, options?: { force?: boolean }) =>
      checkForUpdate({ force: options?.force === true }),
  );
  ipcMain.handle("update:install", async (_event, asset: unknown) => {
    // `update:install` runs a downloaded executable, and its argument crosses the
    // IPC boundary from the renderer. Main therefore decides twice: first that
    // this is the install it already offered and would trust (`updater.ts`), and
    // only then — with a URL no renderer chose — that the operator asked.
    //
    // There is no native confirmation any more. The one button the rail draws
    // ("Restart to update") *is* the operator asking, and a second dialog on top
    // of a button that already says what it does is the click the studio was
    // asked to stop making. What the button cannot do is choose a URL: the asset
    // it sends back is compared against the offer main already downloaded.
    return installUpdate(asset);
  });
  ipcMain.handle("update:openReleasePage", async (_e, url: string) => {
    // The renderer chooses the url, so it is parsed here: this opens the
    // operator's own browser, and the only page the app has any business
    // opening on its behalf is the release it just told them about. `new URL`,
    // not a regex, because the regexes are where `github.com@evil.example` and
    // protocol-relative tricks live.
    let parsed: URL;
    try {
      parsed = new URL(String(url));
    } catch {
      return { ok: false as const, error: "Only GitHub release pages are opened." };
    }
    const host = parsed.hostname.toLowerCase();
    if (
      parsed.protocol !== "https:" ||
      (host !== "github.com" && host !== "www.github.com") ||
      parsed.username ||
      parsed.password
    ) {
      return { ok: false as const, error: "Only GitHub release pages are opened." };
    }
    try {
      await shell.openExternal(parsed.href);
    } catch (error) {
      return {
        ok: false as const,
        error: error instanceof Error ? error.message : String(error),
      };
    }
    return { ok: true as const, value: true as const };
  });

  /**
   * Theme files, v2.
   *
   * A theme is presentation, not life: it lives in the app profile's `themes/`
   * directory, never in the vault, so it is not part of the repository the
   * operator syncs or hands to the companion. The companion authors one by
   * writing a file; this read is how the window learns it changed.
   */
  ipcMain.handle("theme:list", async () => {
    const dir = path.join(app.getPath("userData"), "themes");
    try {
      await fs.promises.mkdir(dir, { recursive: true });
      const entries = (await fs.promises.readdir(dir))
        .filter((file) => THEME_FILE.test(file))
        .sort();
      const files: Array<
        | { file: string; raw: string; mtime: number }
        | { file: string; error: string }
      > = [];
      for (const file of entries) {
        const full = path.join(dir, file);
        try {
          const stat = await fs.promises.stat(full);
          if (stat.size > MAX_THEME_BYTES) {
            files.push({ file, error: "theme file is larger than 256 KB" });
            continue;
          }
          const raw = await fs.promises.readFile(full, "utf8");
          files.push({ file, raw, mtime: stat.mtimeMs });
        } catch (error) {
          files.push({
            file,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }
      // Merge enabled vault-installed theme extensions (live inside the vault,
      // never copied into userData/themes).
      const installedRes = await vault.extensionsList();
      if (installedRes.ok) {
        const seen = new Set(files.map((f) => f.file));
        for (const ext of installedRes.value) {
          if (ext.kind !== "theme" || !ext.enabled) continue;
          const file = `ext-${ext.id}.json`;
          if (!THEME_FILE.test(file) || seen.has(file)) continue;
          const payloadRes = await vault.extensionsGetPayload("theme", ext.id);
          if (!payloadRes.ok) continue;
          const mtime = Date.parse(ext.updatedAt) || Date.now();
          files.push({ file, raw: payloadRes.value.payload, mtime });
          seen.add(file);
        }
      }
      return { ok: true as const, value: files };
    } catch (error) {
      return {
        ok: false as const,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  });

  // The store's rule, not a second copy of it: every writer and the state reader
  // have to agree on what a theme file name is.
  const safeThemeFile = (file: unknown): string | null =>
    typeof file === "string" && THEME_FILE.test(file) ? file : null;

  ipcMain.handle("theme:getState", () =>
    readThemeState().then((value) => ({ ok: true as const, value })),
  );

  ipcMain.handle("theme:setKept", async (_event, file: unknown) => {
    const safe = file === null ? null : safeThemeFile(file);
    if (file !== null && safe === null) {
      return { ok: false as const, error: "theme file must be a lowercase .json name" };
    }
    try {
      await writeThemeState(safe);
      return { ok: true as const, value: { keptFile: safe } };
    } catch (error) {
      return { ok: false as const, error: error instanceof Error ? error.message : String(error) };
    }
  });

  /**
   * Assign one theme file to one vault area, or clear it back to Default.
   * Stored in `theme-state.json` keyed by `(vaultId, areaSlug)` so themes stay
   * profile state and never enter the vault.
   */
  ipcMain.handle(
    "theme:setAreaTheme",
    async (_event, vaultId: unknown, areaSlug: unknown, file: unknown) => {
      const safeVault =
        typeof vaultId === "string" && /^[A-Za-z0-9._-]{1,128}$/.test(vaultId)
          ? vaultId
          : null;
      const safeSlug =
        typeof areaSlug === "string" && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(areaSlug)
          ? areaSlug
          : null;
      const safeFile = file === null ? null : safeThemeFile(file);
      if (!safeVault) {
        return { ok: false as const, error: "vault id is not valid" };
      }
      if (!safeSlug) {
        return { ok: false as const, error: "area slug is not valid" };
      }
      if (file !== null && safeFile === null) {
        return { ok: false as const, error: "theme file must be a lowercase .json name" };
      }
      try {
        const areaThemes = await writeAreaThemeState(safeVault, safeSlug, safeFile);
        return { ok: true as const, value: { areaThemes } };
      } catch (error) {
        return {
          ok: false as const,
          error: error instanceof Error ? error.message : String(error),
        };
      }
    },
  );

  /**
   * Mirror the renderer's live appearance state (mode, palette, modified flag,
   * active area, and active overrides) into `theme-state.json` so the
   * companion's `get_theme` tool sees what the operator is actually wearing.
   */
  ipcMain.handle("theme:syncLive", async (_event, live: unknown) => {
    try {
      const sanitized = sanitizeThemeLiveState(live);
      if (!sanitized) {
        return { ok: false as const, error: "invalid live theme state" };
      }
      await writeThemeLiveState(sanitized);
      return { ok: true as const, value: true };
    } catch (error) {
      return {
        ok: false as const,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  });

  ipcMain.handle("theme:delete", async (_event, file: unknown) => {
    const safe = safeThemeFile(file);
    if (!safe) return { ok: false as const, error: "theme file must be a lowercase .json name" };
    try {
      await fs.promises.rm(path.join(app.getPath("userData"), "themes", safe), { force: true });
      await withThemeStateLock(async () => {
        const state = await readThemeStateFile();
        const nextKept = state.keptFile === safe ? null : state.keptFile;
        let areaChanged = false;
        const nextAreaThemes: Record<string, Record<string, string>> = {};
        for (const [vaultId, mapping] of Object.entries(state.areaThemes)) {
          const filtered: Record<string, string> = {};
          for (const [slug, assigned] of Object.entries(mapping)) {
            if (assigned === safe) {
              areaChanged = true;
            } else {
              filtered[slug] = assigned;
            }
          }
          if (Object.keys(filtered).length > 0) {
            nextAreaThemes[vaultId] = filtered;
          }
        }
        if (nextKept !== state.keptFile || areaChanged) {
          await writeThemeStateFile({
            ...state,
            keptFile: nextKept,
            areaThemes: nextAreaThemes,
          });
        }
      });
      return { ok: true as const, value: { deleted: true } };
    } catch (error) {
      return { ok: false as const, error: error instanceof Error ? error.message : String(error) };
    }
  });

  /*
   * Read one theme file on the operator's behalf — the Customizations editor's load.
   *
   * The write side lives below and in `theme-store.ts`: the parser, the atomic
   * write and the history snapshot are one path now, shared with the
   * companion's `write_theme`, restore and import.
   */
  ipcMain.handle("theme:read", async (_event, file: unknown) => {
    const safe = safeThemeFile(file);
    if (!safe) {
      return { ok: false as const, error: "theme file must be a lowercase .json name" };
    }
    if (safe.startsWith("ext-")) {
      const extId = safe.slice(4, -".json".length);
      const payloadRes = await vault.extensionsGetPayload("theme", extId);
      if (payloadRes.ok) return { ok: true as const, value: payloadRes.value.payload };
    }
    try {
      const full = path.join(app.getPath("userData"), "themes", safe);
      const stat = await fs.promises.stat(full);
      if (stat.size > MAX_THEME_BYTES) {
        return { ok: false as const, error: "theme file is larger than 256 KB" };
      }
      const raw = await fs.promises.readFile(full, "utf8");
      return { ok: true as const, value: raw };
    } catch (error) {
      return {
        ok: false as const,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  });

  /**
   * Write one theme file, and answer for the versions around it.
   *
   * The write itself now lives in `theme-store.ts`, the one module every writer
   * goes through: it validates, keeps the bytes it replaces as history, and
   * renames atomically. This handler keeps only what belongs to IPC — the
   * argument types, the window's immediate notice, and the same `Result`
   * envelope the renderer already handles. The notice matters because the
   * watcher is for files that appear from outside, not for this window's own
   * writes: waiting for the fs event would make Save feel one beat slow.
   */
  ipcMain.handle("theme:write", async (event, file: unknown, raw: unknown) => {
    const safe = safeThemeFile(file);
    if (!safe) {
      return { ok: false as const, error: "theme file must be a lowercase .json name" };
    }
    if (typeof raw !== "string") {
      return { ok: false as const, error: "theme source must be a JSON string" };
    }
    const written = await saveThemeFile(safe, raw);
    if (!written.ok) return written;
    BrowserWindow.fromWebContents(event.sender)?.webContents.send("theme:changed");
    return { ok: true as const, value: { file: written.file } };
  });

  /**
   * The saved versions behind one file's Save button.
   *
   * Empty is a valid answer, not an error: a theme that has never been replaced
   * has no history, and the editor says so in its own empty state.
   */
  ipcMain.handle("theme:history", async (_event, file: unknown) => {
    const safe = safeThemeFile(file);
    if (!safe) {
      return { ok: false as const, error: "theme file must be a lowercase .json name" };
    }
    try {
      return {
        ok: true as const,
        value: { file: safe, versions: await listThemeHistory(safe) },
      };
    } catch (error) {
      return {
        ok: false as const,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  });

  /**
   * Put a saved version back.
   *
   * The id is allow-listed before it reaches the store, because it names a path
   * segment. Restoring is a write, so the window hears `theme:changed` and the
   * bytes it replaced become the next version; `label` is read back from the
   * snapshot so the caller can say what was restored without re-parsing it.
   */
  ipcMain.handle("theme:restore", async (event, file: unknown, id: unknown) => {
    const safe = safeThemeFile(file);
    if (!safe) {
      return { ok: false as const, error: "theme file must be a lowercase .json name" };
    }
    if (!isThemeVersionId(id)) {
      return { ok: false as const, error: "theme version id is not valid" };
    }
    // Read the label before the restore, not after: the restore itself adds a
    // version and prunes the oldest, so the snapshot being restored can be the
    // one the retention window drops. The bytes are read once here for the
    // caller's sentence; the store reads them again to validate and write.
    let label = safe.replace(/\.json$/, "");
    try {
      const raw = await readThemeSnapshot(safe, id);
      if (raw !== null) {
        const json = JSON.parse(raw) as { label?: unknown };
        if (typeof json.label === "string" && json.label.trim()) label = json.label;
      }
    } catch {
      // The restore below will refuse the id if its bytes are not readable.
    }
    const restored = await restoreThemeVersion(safe, id);
    if (!restored.ok) return restored;
    BrowserWindow.fromWebContents(event.sender)?.webContents.send("theme:changed");
    return { ok: true as const, value: { file: restored.file, label } };
  });

  /**
   * Copy a theme file from somewhere on disk into the profile.
   *
   * In the product the path comes from the operator's own dialog, so the
   * renderer never supplies one — a renderer that could name the path could
   * read any file the app can. The rig cannot drive a native dialog and gets
   * the queued fixture instead, taken only when the whole seam is live. A
   * cancelled dialog is `{ ok: true, value: null }`: backing out is not a
   * failure. The copy is not kept automatically — the watcher previews it like
   * any other write, and the operator's Keep is still the consent.
   */
  ipcMain.handle("theme:import", async (event) => {
    let sourcePath: string | null = null;
    if (E2E_ACTIVE && E2E.themeImportSources?.length) {
      sourcePath = E2E.themeImportSources.shift() ?? null;
    } else {
      const win = windowFromEvent(event);
      const options: Electron.OpenDialogOptions = {
        title: "Import theme",
        filters: [{ name: "LifeQuest theme", extensions: ["json"] }],
        properties: ["openFile"],
      };
      const result = win
        ? await dialog.showOpenDialog(win, options)
        : await dialog.showOpenDialog(options);
      if (result.canceled || result.filePaths.length === 0) {
        return { ok: true as const, value: null };
      }
      sourcePath = result.filePaths[0] ?? null;
    }
    if (!sourcePath) return { ok: true as const, value: null };
    const imported = await importThemeFile(sourcePath);
    if (!imported.ok) return imported;
    BrowserWindow.fromWebContents(event.sender)?.webContents.send("theme:changed");
    return { ok: true as const, value: imported.value };
  });

  /**
   * Choose a background picture and copy it into the profile.
   *
   * The picture is the operator's own, so the path comes from their dialog and
   * never from the renderer — a renderer that could name the path could read any
   * file the app can. The rig gets a queued fixture instead, taken only when the
   * whole seam is live. Cancelling is `{ ok: true, value: null }`: backing out is
   * not a failure. What comes back is the *stored* file name, which is what a
   * theme or the operator's override names from then on.
   */
  ipcMain.handle("theme:pickBackground", async (event) => {
    let sourcePath: string | null = null;
    if (E2E_ACTIVE && E2E.themeBackgroundSources) {
      // A defined queue is the rig's stand-in for the dialog for the whole run:
      // once it is empty the answer is a cancel, never a native dialog a
      // headless rig could not see. (The import queue above opens the dialog
      // again instead, because one import per run is all that rig needs.)
      sourcePath = E2E.themeBackgroundSources.shift() ?? null;
    } else {
      const win = windowFromEvent(event);
      const options: Electron.OpenDialogOptions = {
        title: "Choose a background picture",
        filters: [
          {
            name: "Pictures",
            extensions: ["png", "jpg", "jpeg", "webp", "gif"],
          },
        ],
        properties: ["openFile"],
      };
      const result = win
        ? await dialog.showOpenDialog(win, options)
        : await dialog.showOpenDialog(options);
      if (result.canceled || result.filePaths.length === 0) {
        return { ok: true as const, value: null };
      }
      sourcePath = result.filePaths[0] ?? null;
    }
    if (!sourcePath) return { ok: true as const, value: null };
    const stored = await storeBackground(sourcePath);
    if (!stored.ok) return stored;
    return { ok: true as const, value: stored.value };
  });

  /**
   * One stored picture's bytes, for the page to draw.
   *
   * The renderer supplies only the stored file name; `readBackground` proves it
   * is one of ours and re-checks the bytes. A read failure is quiet data — the
   * drawn preset keeps painting — so the refusal is passed through as the
   * module's one sentence rather than turned into an error the page would show.
   */
  ipcMain.handle("theme:readBackground", async (_event, file: unknown) => {
    if (typeof file !== "string") {
      return { ok: false as const, error: "That picture could not be read." };
    }
    const picture = await readBackground(file);
    if (!picture.ok) return picture;
    return {
      ok: true as const,
      value: { file, mime: picture.value.mime, bytes: picture.value.bytes },
    };
  });

  ipcMain.handle("theme:openFolder", async () => {
    const dir = path.join(app.getPath("userData"), "themes");
    try {
      await fs.promises.mkdir(dir, { recursive: true });
      const failure = await shell.openPath(dir);
      return failure ? { ok: false as const, error: failure } : { ok: true as const, value: true };
    } catch (error) {
      return { ok: false as const, error: error instanceof Error ? error.message : String(error) };
    }
  });

  // ── Vault-installed Extensions (Catalog: Cards & Themes) ──────────────────
  const notifyThemesChanged = () => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send("theme:changed");
    }
  };
  const notifyExtensionsUpdated = (notices: unknown[]) => {
    if (notices.length === 0) return;
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send("extensions:updated", notices);
    }
  };

  ipcMain.handle("extensions:list", () => vault.extensionsList());
  ipcMain.handle("extensions:catalog", () => vault.extensionsCatalog());
  ipcMain.handle(
    "extensions:install",
    async (_event, input: { registryId?: string; kind: "card" | "theme"; id: string }) => {
      const res = await vault.extensionsInstall(input);
      if (res.ok) {
        if (input.kind === "theme") notifyThemesChanged();
        if (res.value.notice) notifyExtensionsUpdated([res.value.notice]);
      }
      return res;
    },
  );
  ipcMain.handle("extensions:installLocal", async (event) => {
    let folderPath: string | null = null;
    if (E2E_ACTIVE && E2E.extensionLocalSources && E2E.extensionLocalSources.length > 0) {
      folderPath = E2E.extensionLocalSources.shift() ?? null;
    } else {
      const win = windowFromEvent(event);
      const options: Electron.OpenDialogOptions = {
        title: "Choose an extension folder",
        properties: ["openDirectory"],
      };
      const result = win
        ? await dialog.showOpenDialog(win, options)
        : await dialog.showOpenDialog(options);
      if (result.canceled || result.filePaths.length === 0) {
        return { ok: true as const, value: null };
      }
      folderPath = result.filePaths[0] ?? null;
    }
    if (!folderPath) return { ok: true as const, value: null };
    const res = await vault.extensionsInstallLocal(folderPath);
    if (res.ok && res.value.kind === "theme") notifyThemesChanged();
    return res;
  });
  ipcMain.handle(
    "extensions:setSettings",
    async (
      _event,
      kind: "card" | "theme",
      id: string,
      patch: { enabled?: boolean; autoUpdate?: boolean },
    ) => {
      const res = await vault.extensionsSetSettings(kind, id, patch);
      if (res.ok && kind === "theme") notifyThemesChanged();
      return res;
    },
  );
  ipcMain.handle("extensions:history", (_event, kind: "card" | "theme", id: string) =>
    vault.extensionsHistory(kind, id),
  );
  ipcMain.handle(
    "extensions:rollback",
    async (_event, kind: "card" | "theme", id: string, historyId: string | null) => {
      const res = await vault.extensionsRollback(kind, id, historyId);
      if (res.ok && kind === "theme") notifyThemesChanged();
      return res;
    },
  );
  ipcMain.handle("extensions:remove", async (_event, kind: "card" | "theme", id: string) => {
    const res = await vault.extensionsRemove(kind, id);
    if (res.ok && kind === "theme") notifyThemesChanged();
    return res;
  });
  ipcMain.handle("extensions:checkUpdates", async () => {
    const res = await vault.extensionsCheckUpdates();
    if (res.ok && res.value.updated.length > 0) {
      notifyExtensionsUpdated(res.value.updated);
      if (res.value.updated.some((n) => n.kind === "theme")) {
        notifyThemesChanged();
      }
    }
    return res;
  });
  ipcMain.handle("extensions:cardData", (_event, id: string, domainSlug: string | null) =>
    vault.extensionsCardData(id, domainSlug),
  );

  ipcMain.handle("theme:export", async (_event, theme: unknown) => {
    const parsed = parseThemeFile(theme);
    if (!parsed.ok) return { ok: false as const, error: parsed.error };
    const result = await dialog.showSaveDialog({
      title: "Export theme",
      defaultPath: path.join(app.getPath("documents"), `${parsed.theme.name}.json`),
      filters: [{ name: "LifeQuest theme", extensions: ["json"] }],
    });
    if (result.canceled || !result.filePath) return { ok: true as const, value: null };
    try {
      await fs.promises.writeFile(result.filePath, `${JSON.stringify(parsed.theme, null, 2)}\n`);
      return { ok: true as const, value: { path: result.filePath } };
    } catch (error) {
      return { ok: false as const, error: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle("window:getChrome", () => ({
    overlay: usesTitleBarOverlay(),
    platform: process.platform,
  }));
  ipcMain.handle(
    "window:setTitleBarOverlay",
    (event, opts: { color: string; symbolColor: string }) => {
      const win = windowFromEvent(event);
      if (!win || win.isDestroyed()) return;
      try {
        win.setTitleBarOverlay({
          color: opts.color,
          symbolColor: opts.symbolColor,
          height: TITLEBAR_OVERLAY_HEIGHT,
        });
      } catch {
        // Overlay unsupported on this window (e.g. macOS).
      }
    },
  );
  ipcMain.handle("window:isMaximized", (event) => {
    return windowFromEvent(event)?.isMaximized() ?? false;
  });
  ipcMain.on("window:minimize", (event) => {
    windowFromEvent(event)?.minimize();
  });
  ipcMain.on("window:close", (event) => {
    windowFromEvent(event)?.close();
  });
  ipcMain.on("window:toggleMaximize", (event) => {
    const win = windowFromEvent(event);
    if (!win || win.isDestroyed()) return;
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
  });
}

/**
 * Watch the profile's `themes/` directory and tell the window when it moves.
 *
 * Hot reload is the whole authoring loop: the companion writes a theme file and
 * the window wearing it repaints, without a restart and without an IPC call from
 * the renderer. `fs.watch` is deliberately unconditional — the renderer reads
 * the directory itself when it hears this, so a spurious event costs one read.
 */
let themeWatcher: fs.FSWatcher | null = null;

function startThemeWatcher(win: BrowserWindow): void {
  if (themeWatcher) return;
  const dir = path.join(app.getPath("userData"), "themes");
  void fs.promises
    .mkdir(dir, { recursive: true })
    .then(() => {
      try {
        themeWatcher = fs.watch(dir, { persistent: false }, () => {
          if (win.isDestroyed()) return;
          win.webContents.send("theme:changed");
        });
      } catch {
        // A missing watch only costs hot reload; the next launch reads the
        // directory anyway.
      }
    })
    .catch(() => {
      // Same: an unwritable profile is a bigger problem than a theme.
    });
}

/**
 * The app's one window, published for the e2e seam.
 *
 * `bootForE2e` must hand back the window the PRODUCT created, not a second one:
 * a rig that opened its own would be testing its own boot rather than the app's.
 * `bootForE2e` also has to be safe to call after `app.whenReady()` has already
 * run the product's boot — registering the ipc handlers twice throws — so the
 * handlers are registered once behind this latch.
 */
let ipcRegistered = false;

/** The kept theme's file name, in the app profile; the tools read it too. */
const themeStateFile = (): string => path.join(app.getPath("userData"), "theme-state.json");

/**
 * The gallery names that existed when the legacy `showcaseSeeded` boolean was
 * written. A profile carrying that boolean is handed exactly these names by the
 * read below, so the migration cannot invent a names list the profile never saw.
 */
const LEGACY_SHOWCASE_NAMES: readonly string[] = [
  "showcase-solar-system",
  "showcase-helios",
];

/**
 * What the profile remembers about themes: which file is kept, and which
 * bundled gallery names have been seeded into it.
 *
 * `seededShowcase` holds theme NAMES (`showcase-solar-system`), not file names:
 * the name a removal is remembered against is the one `SHOWCASE_THEMES` carries.
 * It replaced the old `showcaseSeeded: true` boolean, which could only remember
 * "the first gallery happened" and so could never hand an existing profile the
 * three newer examples without re-adding files the operator had deleted.
 */
type ThemeLiveState = {
  mode: "system" | "light" | "dark";
  resolvedMode: "light" | "dark";
  palette: string;
  modified: boolean;
  activeArea: string | null;
  activeThemeFile: string | null;
  overrides: {
    chrome?: Record<string, unknown>;
    material?: Record<string, unknown>;
    scene?: Record<string, unknown>;
    composition?: Record<string, unknown>;
    palette?: string | null;
  };
};

type ThemeStateFile = {
  keptFile: string | null;
  seededShowcase: string[];
  /**
   * Theme name -> SHA-256 of the bundled bytes LifeQuest last seeded or
   * upgraded for it. Comparing the file on disk with this tells an untouched
   * bundled preset (safe to refresh on upgrade) from the operator's own edit.
   */
  seededShowcaseHashes: Record<string, string>;
  /** Per-vault, per-area theme file assignments: vaultId -> { areaSlug -> file } */
  areaThemes: Record<string, Record<string, string>>;
  /** Last live studio snapshot mirrored from the renderer for companion tools. */
  live?: ThemeLiveState;
};

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const sanitizeAreaThemes = (
  value: unknown,
): Record<string, Record<string, string>> => {
  if (!isPlainObject(value)) return {};
  const result: Record<string, Record<string, string>> = {};
  for (const [vaultId, rawMap] of Object.entries(value)) {
    if (!/^[A-Za-z0-9._-]{1,128}$/.test(vaultId) || !isPlainObject(rawMap)) {
      continue;
    }
    const clean: Record<string, string> = {};
    for (const [slug, file] of Object.entries(rawMap)) {
      if (
        /^[a-z0-9][a-z0-9_-]{0,63}$/.test(slug) &&
        typeof file === "string" &&
        THEME_FILE.test(file)
      ) {
        clean[slug] = file;
      }
    }
    if (Object.keys(clean).length > 0) result[vaultId] = clean;
  }
  return result;
};

const sanitizeThemeLiveState = (value: unknown): ThemeLiveState | undefined => {
  if (!isPlainObject(value)) return undefined;
  const mode =
    value.mode === "system" || value.mode === "light" || value.mode === "dark"
      ? value.mode
      : null;
  const resolvedMode =
    value.resolvedMode === "light" || value.resolvedMode === "dark"
      ? value.resolvedMode
      : null;
  const palette =
    typeof value.palette === "string" && /^[a-z0-9][a-z0-9-]{0,39}$/.test(value.palette)
      ? value.palette
      : null;
  if (!mode || !resolvedMode || !palette) return undefined;
  const activeArea =
    typeof value.activeArea === "string" && /^[a-z0-9][a-z0-9-]{0,63}$/.test(value.activeArea)
      ? value.activeArea
      : null;
  const activeThemeFile =
    typeof value.activeThemeFile === "string" && THEME_FILE.test(value.activeThemeFile)
      ? value.activeThemeFile
      : null;
  const rawOverrides = isPlainObject(value.overrides) ? value.overrides : {};
  const overrides: ThemeLiveState["overrides"] = {};
  if (isPlainObject(rawOverrides.chrome) && Object.keys(rawOverrides.chrome).length > 0) {
    overrides.chrome = rawOverrides.chrome;
  }
  if (isPlainObject(rawOverrides.material) && Object.keys(rawOverrides.material).length > 0) {
    overrides.material = rawOverrides.material;
  }
  if (isPlainObject(rawOverrides.scene) && Object.keys(rawOverrides.scene).length > 0) {
    overrides.scene = rawOverrides.scene;
  }
  if (
    isPlainObject(rawOverrides.composition) &&
    Object.keys(rawOverrides.composition).length > 0
  ) {
    overrides.composition = rawOverrides.composition;
  }
  if (
    typeof rawOverrides.palette === "string" &&
    /^[a-z0-9][a-z0-9-]{0,39}$/.test(rawOverrides.palette)
  ) {
    overrides.palette = rawOverrides.palette;
  }
  return {
    mode,
    resolvedMode,
    palette,
    modified: Boolean(value.modified),
    activeArea,
    activeThemeFile,
    overrides,
  };
};

/**
 * The seeded names a state file claims, filtered to ones that could be ours.
 *
 * A trailing `.json` is tolerated and stripped: the stored shape is names, but
 * a hand-edited file (or a future write) may spell one as a file name, and both
 * spellings mean the same gallery entry. Every entry then has to pass the same
 * theme-file rule as a real file, so a corrupt state file can never make the
 * seeder believe it already handed over a theme that is not in the gallery.
 */
const seededShowcaseNames = (value: unknown): string[] => {
  if (!Array.isArray(value)) return [];
  const names = value
    .filter((name): name is string => typeof name === "string")
    .map((name) => name.trim().replace(/\.json$/i, ""))
    .filter((name) => THEME_FILE.test(`${name}.json`));
  return [...new Set(names)];
};

/**
 * The recorded bundled-content hashes, filtered to entries that could be ours:
 * a theme name that passes the theme-file rule and a 64-char lowercase hex
 * digest. Anything else in a hand-edited file is dropped, so a corrupt state
 * file can never make the seeder treat an operator's file as bundled.
 */
const sanitizeSeededShowcaseHashes = (value: unknown): Record<string, string> => {
  if (!isPlainObject(value)) return {};
  const result: Record<string, string> = {};
  for (const [name, hash] of Object.entries(value)) {
    if (
      THEME_FILE.test(`${name}.json`) &&
      typeof hash === "string" &&
      /^[0-9a-f]{64}$/.test(hash)
    ) {
      result[name] = hash;
    }
  }
  return result;
};

const readThemeStateFile = async (): Promise<ThemeStateFile> => {
  try {
    const raw = JSON.parse(await fs.promises.readFile(themeStateFile(), "utf8"));
    const kept = raw && typeof raw.keptFile === "string" ? raw.keptFile : null;
    // The array shape wins when it exists; only a file written before it (the
    // legacy boolean) falls back to the two names that existed then.
    const seededShowcase = Array.isArray(raw?.seededShowcase)
      ? seededShowcaseNames(raw.seededShowcase)
      : raw?.showcaseSeeded === true
        ? [...LEGACY_SHOWCASE_NAMES]
        : [];
    const seededShowcaseHashes = sanitizeSeededShowcaseHashes(raw?.seededShowcaseHashes);
    const areaThemes = sanitizeAreaThemes(raw?.areaThemes);
    const live = sanitizeThemeLiveState(raw?.live);
    return {
      keptFile: kept && THEME_FILE.test(kept) ? kept : null,
      seededShowcase,
      seededShowcaseHashes,
      areaThemes,
      ...(live ? { live } : {}),
    };
  } catch {
    return { keptFile: null, seededShowcase: [], seededShowcaseHashes: {}, areaThemes: {} };
  }
};
const readThemeState = async (): Promise<{
  keptFile: string | null;
  areaThemes: Record<string, Record<string, string>>;
}> => {
  const { keptFile, areaThemes } = await readThemeStateFile();
  return { keptFile, areaThemes };
};
const writeThemeStateFile = async (state: ThemeStateFile): Promise<void> => {
  const next = {
    keptFile: state.keptFile,
    // An empty list means this profile has never seeded anything, which is the
    // same fact as an absent key; omitting it keeps such a file exactly as
    // small as the old `{ keptFile }` one.
    ...(state.seededShowcase.length > 0
      ? { seededShowcase: state.seededShowcase }
      : {}),
    ...(Object.keys(state.seededShowcaseHashes).length > 0
      ? { seededShowcaseHashes: state.seededShowcaseHashes }
      : {}),
    ...(Object.keys(state.areaThemes).length > 0
      ? { areaThemes: state.areaThemes }
      : {}),
    ...(state.live ? { live: state.live } : {}),
  };
  await atomicWriteFile(themeStateFile(), `${JSON.stringify(next, null, 2)}\n`);
};
/** Serialize every read-modify-write on `theme-state.json` so concurrent IPC calls never clobber each other. */
function withThemeStateLock<T>(task: () => Promise<T>): Promise<T> {
  return withFileLock(fileLockKey(themeStateFile()), task);
}

const writeThemeState = async (keptFile: string | null): Promise<void> =>
  withThemeStateLock(async () => {
    const previous = await readThemeStateFile();
    await writeThemeStateFile({ ...previous, keptFile });
  });
const writeAreaThemeState = async (
  vaultId: string,
  areaSlug: string,
  file: string | null,
): Promise<Record<string, Record<string, string>>> =>
  withThemeStateLock(async () => {
    const previous = await readThemeStateFile();
    const nextAreaThemes: Record<string, Record<string, string>> = {
      ...previous.areaThemes,
    };
    const vaultMap = { ...(nextAreaThemes[vaultId] ?? {}) };
    if (file === null) {
      delete vaultMap[areaSlug];
    } else {
      vaultMap[areaSlug] = file;
    }
    if (Object.keys(vaultMap).length === 0) {
      delete nextAreaThemes[vaultId];
    } else {
      nextAreaThemes[vaultId] = vaultMap;
    }
    await writeThemeStateFile({ ...previous, areaThemes: nextAreaThemes });
    return nextAreaThemes;
  });
const writeThemeLiveState = async (live: ThemeLiveState): Promise<void> =>
  withThemeStateLock(async () => {
    const previous = await readThemeStateFile();
    await writeThemeStateFile({ ...previous, live });
  });

/** A bundled theme's exact on-disk bytes, the one spelling its hash is taken over. */
const serializeShowcaseTheme = (theme: ThemeFile): string =>
  `${JSON.stringify(theme, null, 2)}\n`;

/** SHA-256 hex over a theme file's text, with Windows line endings normalised. */
const hashShowcaseContent = (content: string): string =>
  crypto.createHash("sha256").update(content.replace(/\r\n/g, "\n"), "utf8").digest("hex");

/**
 * Seed the bundled gallery into the profile's themes directory and refresh an
 * untouched preset when a newer release changes it.
 *
 * A name the state does not record yet is written with `wx`, so an existing
 * file is never overwritten: the operator's own file of that name is theirs and
 * stays. The name is recorded either way, and because a recorded name is NEVER
 * re-added, a later Remove stays final: a missing file for a seeded name is an
 * operator removal and is left missing.
 *
 * A name already recorded — or a retired preset still present on an upgraded
 * profile (`RETIRED_SHOWCASE_THEMES`) — is compared by content hash:
 * `seededShowcaseHashes` remembers the bytes LifeQuest last wrote, and a file
 * whose disk hash matches that (or a pre-hash legacy revision in
 * `LEGACY_SHOWCASE_HASHES`) was never edited, so it is atomically replaced with
 * the current bundled bytes. Any other content is the operator's edit and is
 * left alone. A file whose hash already equals the bundled bytes is only
 * recorded, never rewritten, so its mtime stays put and no watcher fires.
 * Retired presets are never seeded into fresh profiles or recreated if removed.
 *
 * The state is persisted once, at the end, and only when something changed: a
 * steady-state boot that finds everything current reads nothing from disk and
 * writes nothing. A failure here is not fatal — a missing gallery is a lost
 * example, not the studio — but it is said out loud in the main log.
 */
const seedShowcaseThemes = async (): Promise<void> => {
  const dir = path.join(app.getPath("userData"), "themes");
  try {
    await withThemeStateLock(async () => {
      const state = await readThemeStateFile();
      const seeded = [...state.seededShowcase];
      const hashes: Record<string, string> = { ...state.seededShowcaseHashes };
      let dirty = false;
      let dirReady = false;

      const refreshExistingTheme = async (theme: ThemeFile): Promise<void> => {
        const nextContent = serializeShowcaseTheme(theme);
        const nextHash = hashShowcaseContent(nextContent);
        const recordedHash = hashes[theme.name];
        if (recordedHash === nextHash) return;
        const filePath = path.join(dir, `${theme.name}.json`);
        let diskContent: string;
        try {
          diskContent = await fs.promises.readFile(filePath, "utf8");
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
          // Absent on disk (removed by the operator, or never seeded for a
          // retired preset). Never recreate it.
          if (recordedHash !== undefined) {
            delete hashes[theme.name];
            dirty = true;
          }
          return;
        }
        const diskHash = hashShowcaseContent(diskContent);
        if (diskHash === nextHash) {
          hashes[theme.name] = nextHash;
          dirty = true;
          return;
        }
        const untouched =
          recordedHash !== undefined
            ? diskHash === recordedHash
            : (LEGACY_SHOWCASE_HASHES[theme.name]?.includes(diskHash) ?? false);
        if (untouched) {
          await atomicWriteFile(filePath, nextContent);
          hashes[theme.name] = nextHash;
          dirty = true;
          return;
        }
        // The operator customized this file; leave it exactly as it is.
        if (recordedHash !== undefined) {
          delete hashes[theme.name];
          dirty = true;
        }
      };

      for (const theme of SHOWCASE_THEMES) {
        if (!seeded.includes(theme.name)) {
          const nextContent = serializeShowcaseTheme(theme);
          const nextHash = hashShowcaseContent(nextContent);
          const filePath = path.join(dir, `${theme.name}.json`);
          if (!dirReady) {
            await fs.promises.mkdir(dir, { recursive: true });
            dirReady = true;
          }
          try {
            await fs.promises.writeFile(filePath, nextContent, { flag: "wx" });
            seeded.push(theme.name);
            hashes[theme.name] = nextHash;
            dirty = true;
            continue;
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
          }
          // The file predates seeding. Record the name — it is never re-added —
          // and claim it only when its bytes are already the bundled ones.
          seeded.push(theme.name);
          dirty = true;
          try {
            const existing = await fs.promises.readFile(filePath, "utf8");
            if (hashShowcaseContent(existing) === nextHash) {
              hashes[theme.name] = nextHash;
            }
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
          }
          continue;
        }
        await refreshExistingTheme(theme);
      }

      for (const theme of RETIRED_SHOWCASE_THEMES) {
        await refreshExistingTheme(theme);
      }

      if (dirty) {
        await writeThemeStateFile({
          ...state,
          seededShowcase: seeded,
          seededShowcaseHashes: hashes,
        });
      }
    });
  } catch (error) {
    console.error("showcase seed failed:", error);
  }
};
let windowReady: Promise<BrowserWindow> | null = null;

/**
 * Boot the app for a caller other than the packaged entry point.
 *
 * The e2e seam at the top of this file isolates the profile; this gives a rig a
 * supported way to run the SAME ipc handlers and the SAME window the product
 * runs, instead of re-implementing them and testing a copy.
 */
export async function bootForE2e(): Promise<BrowserWindow> {
  await app.whenReady();
  if (!ipcRegistered) {
    ipcRegistered = true;
    registerIpcHandlers();
  }
  if (windowReady) return windowReady;
  windowReady = (async () => {
    await Promise.all([
      harness.loadHarnessSelection(),
      phone.initPhoneMachineState(),
      seedShowcaseThemes(),
    ]);
    void vault.preopenLastVault();
    return createWindow();
  })();
  return windowReady;
}

/**
 * The window icon: the mark the taskbar button wears when the shell cannot
 * resolve one from the executable.
 *
 * Windows draws an executable's own icon for a taskbar button only while that
 * button's AppUserModelID resolves to a registered shortcut. A copy launched
 * from the portable zip, or pinned before the installer's Start Menu shortcut
 * existed, resolves to nothing and the button falls back to the generic
 * "unknown application" glyph. Setting the icon on the window instead makes the
 * button carry the mark itself, whatever the shell knows about the app.
 *
 * `build/icon.ico` and `build/icon.png` are copied beside the app by
 * electron-builder's `extraResources`, because `build/` is not inside app.asar;
 * Windows takes the ICO (the multi-size file the shell wants) and the other
 * platforms take the PNG. Development reads the committed PNG from the source
 * tree.
 */
function windowIcon(): string | undefined {
  if (app.isPackaged) {
    const packed = path.join(
      process.resourcesPath,
      process.platform === "win32" ? "icon.ico" : "icon.png",
    );
    return fs.existsSync(packed) ? packed : undefined;
  }
  const icon = path.join(__dirname, "..", "build", "icon.png");
  return fs.existsSync(icon) ? icon : undefined;
}

async function createWindow() {
  const overlay = usesTitleBarOverlay();
  const windowIconPath = windowIcon();
  const win = new BrowserWindow({    width: 1280,
    height: 800,
    titleBarStyle: "hidden",
    ...(windowIconPath ? { icon: windowIconPath } : {}),
    ...(overlay
      ? {
          titleBarOverlay: {
            color: DEFAULT_OVERLAY_COLOR,
            symbolColor: DEFAULT_OVERLAY_SYMBOL,
            height: TITLEBAR_OVERLAY_HEIGHT,
          },
        }
      : {}),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      // A packaged build has no DevTools: it is the whole preload bridge in a
      // REPL, and nothing in production needs it. Development and e2e keep it.
      devTools: isDev,
    },
  });

  // The one window main owns. The packaged IPC allowlist and the navigation
  // guards both key off it (rig-created harness windows are deliberately left
  // alone; see `installContentGuards` and `isTrustedIpcSender`).
  productWindow = win;
  win.on("close", (event) => {
    if (
      !isQuitting &&
      !isUpdateInstallInFlight() &&
      phone.shouldKeepInTray() &&
      syncTray()
    ) {
      event.preventDefault();
      win.hide();
    }
  });
  win.on("closed", () => {
    if (productWindow === win) productWindow = null;
  });
  startThemeWatcher(win);

  if (process.platform !== "darwin") {
    win.removeMenu();
  }
  registerWindowAccelerators(win);
  installContentGuards(win);
  // Hidden only for an e2e rig that asked for it, and applied after Electron
  // has already shown the window during load (see the E2E block at the top).
  if (!E2E.showWindow) {
    win.hide();
  }

  const sendMaximized = () => {
    if (win.isDestroyed()) return;
    win.webContents.send("window:maximizeChanged", win.isMaximized());
  };
  win.on("maximize", sendMaximized);
  win.on("unmaximize", sendMaximized);

  // External edits: on focus, re-stat doctrine files and notify renderer.
  // Channel name matches preload.ts (`vault:fileChanged`).
  //
  // Focus also announces a data change unconditionally, which is the app's
  // catch-all: the vault is a folder the operator syncs, opens in other tools,
  // and lets the companion write to with tools this process never sees. Coming
  // back to the window is the moment to re-read the numbers — the same thing a
  // spreadsheet does when you return to it — and one repaint of the visible
  // cards per focus is a price worth paying for never showing a stale figure.
  //
  // The inbox's cached list is a reader of that signal like any other, and
  // focus is also the moment a Decision file changed by a sync client or a hand
  // repair becomes visible: it is invalidated here for the same reason, and the
  // read that follows draws the vault as it is now.
  /**
   * How close together two focus refreshes may be before the second is dropped.
   *
   * A return to the window is worth re-reading the vault for; a NATIVE DIALOG,
   * a menu or an Alt-Tab that comes straight back is not a return from anywhere
   * — the window never stopped being the one the operator was working in, and
   * the vault it would re-read is the one already painted. Each of those costs
   * a decision-list invalidation, a change signal to every provider and a
   * doctrine sweep, so a flicker was a board-wide repaint storm.
   *
   * The window is measured between REFRESHES rather than between blur and focus
   * on purpose: a rig (or an operator) that blurs for 300 ms after a long idle
   * still gets its refresh, and only a genuine burst is coalesced.
   */
  const FOCUS_REFRESH_MIN_MS = 1_500;
  let lastFocusRefreshAt = 0;
  win.on("focus", () => {
    const now = Date.now();
    if (lastFocusRefreshAt !== 0 && now - lastFocusRefreshAt < FOCUS_REFRESH_MIN_MS) {
      return;
    }
    lastFocusRefreshAt = now;
    vault.onWindowFocusInvalidate();
    invalidateDecisionList();
    noteDataChanged(["all"]);
    void (async () => {
      try {
        const changes = await vault.detectExternalDoctrineChanges();
        if (win.isDestroyed() || changes.length === 0) return;
        for (const change of changes) {
          win.webContents.send("vault:fileChanged", change);
        }
      } catch {
        // Ignore focus-check failures (e.g. vault mid-close).
      }
    })();
  });

  if (isDev) {
    await win.loadURL(DEV_SERVER_URL);
  } else {
    await win.loadFile(APP_INDEX_PATH);
  }
  return win;
}

/**
 * The USD→ZAR rate, refreshed every hour while the app is open.
 *
 * A timer rather than a fetch on each draw: a card re-runs its spec every time it
 * is drawn, and a rate that was read once an hour is the same fact for every card
 * on the board and every conversion in a report. It is also the only shape that
 * works with no window open at all.
 *
 * Two things it deliberately does NOT do. It does not fire when no vault is open
 * — there is nowhere to write — and it does not fire again while the previous
 * read is still in flight, because an hourly timer that overlaps itself on a slow
 * source would queue reads faster than they finish.
 */
const FX_REFRESH_MS = 60 * 60 * 1000;
let fxRefreshing = false;
let fxTimer: NodeJS.Timeout | null = null;

async function refreshFxNow(): Promise<void> {
  if (fxRefreshing || !vault.fxVaultOpen()) return;
  fxRefreshing = true;
  try {
    const res = await vault.fxRateRefresh();
    // A vault with no finance kit is the normal case, not an error worth
    // shouting about: the loop simply has nothing to refresh.
    if (res.ok && res.value && (res.value as { refreshed?: boolean }).refreshed) {
      console.log(`[fx] USD→ZAR ${(res.value as { rate?: number }).rate} as of ${(res.value as { asOf?: string }).asOf}`);
      // The rate is what every USD amount on the board is worth: a new one moves
      // the numbers on cards that no row write will ever touch. A refresh that
      // changed nothing announces nothing, so an idle vault stays quiet.
      noteDataChanged();
    }
  } catch {
    // A refresh must never take the app down; the failure is recorded in the
    // vault by `refreshFxRate` and read back by the Settings surface.
  } finally {
    fxRefreshing = false;
  }
}

function startFxRefreshLoop(): void {
  if (fxTimer) return;
  fxTimer = setInterval(() => void refreshFxNow(), FX_REFRESH_MS);
}

/** Exported for the e2e seam: a rig should not wait an hour to see a refresh. */
/**
 * E2E seam: the companion's MCP door, so a rig can exercise the real tool path
 * (transport, schema advertising, dispatch) instead of calling a tool body.
 *
 * Same shape as `fxRefreshForE2e`: exported only for the rigs, and only after
 * `bootForE2e` has opened a vault — before that the token has no vault to pair.
 */
export async function e2eCompanionDoor(): Promise<{
  url: string;
  token: string;
} | null> {
  const url = vault.getMcpUrl();
  const token = await vault.ensureCurrentCompanionToken();
  if (!url || !token.ok) return null;
  return { url, token: token.value };
}

export async function fxRefreshForE2e(): Promise<void> {
  await refreshFxNow();
}

/**
 * Tell whatever is open that the feed answered on the watch's clock.
 *
 * The renderer gets every answer the watch reports — a release to show, or the
 * news that a release is gone — over one channel, so the dock's badge and its
 * dialog always draw the feed's latest answer rather than two views that can
 * disagree. The OS notification is the second half, and it fires only when the
 * window is not focused: an operator looking at the studio already sees the
 * build number glowing, and two notifications for one release would be one too
 * many.
 *
 * The e2e seam skips it. A hidden rig window is never focused, so without this
 * the suite would fire a real desktop notification on the machine running it —
 * a side effect no rig asked for, and nothing a hidden window can screenshot.
 */
function announceUpdateNews(news: UpdateWatchNews): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send("update:decision", news);
  }
  if (news.state !== "available" || E2E_ACTIVE) return;
  const win = productWindow;
  if (win && !win.isDestroyed() && win.isFocused()) return;
  if (!Notification.isSupported()) return;
  try {
    const notification = new Notification({
      title: `LifeQuest ${news.latest} is available`,
      body: "Open LifeQuest to download and install it.",
    });
    // Clicking the notification is the operator answering it: bring the window
    // that carries the offer to the front rather than leaving them to find it in
    // the taskbar. The glowing build number is already waiting there.
    notification.on("click", () => {
      const target = productWindow;
      if (!target || target.isDestroyed()) return;
      if (target.isMinimized()) target.restore();
      target.show();
      target.focus();
    });
    notification.show();
  } catch {
    // A notification is a courtesy; the dock's glowing build number carries the
    // news whether or not the OS accepts it.
  }
}

app.whenReady().then(() => {
  if (!hasSingleInstanceLock) return;
  if (!ipcRegistered) {
    ipcRegistered = true;
    registerIpcHandlers();
  }
  phone.setPhoneTrayListener(() => {
    syncTray();
  });
  // Permissions are denied by default, for every session that might load a
  // document. Two deliberate, tightly scoped exceptions exist:
  //  1. `clipboard-sanitized-write` for the Copy buttons (write-only, never read).
  //  2. `media` strictly for audio-only microphone capture on the primary studio
  //     window (`productWindow.webContents`), never camera/video, never child
  //     windows or sandboxed page frames (`LAWS/VOICE.md`).
  const ALLOWED_PERMISSIONS = new Set(["clipboard-sanitized-write"]);
  session.defaultSession.setPermissionRequestHandler(
    (contents, permission, callback, details) => {
      if (ALLOWED_PERMISSIONS.has(permission)) {
        callback(true);
        return;
      }
      if (
        permission === "media" &&
        productWindow &&
        !productWindow.isDestroyed() &&
        contents === productWindow.webContents
      ) {
        const rawMediaTypes =
          details && "mediaTypes" in details ? details.mediaTypes : undefined;
        const mediaTypes: string[] = Array.isArray(rawMediaTypes)
          ? rawMediaTypes
          : [];
        const audioOnly =
          mediaTypes.length > 0 &&
          mediaTypes.every((kind) => kind === "audio");
        callback(audioOnly);
        return;
      }
      callback(false);
    },
  );
  session.defaultSession.setPermissionCheckHandler(
    (contents, permission, _requestingOrigin, details) => {
      if (ALLOWED_PERMISSIONS.has(permission)) return true;
      if (
        permission === "media" &&
        productWindow &&
        !productWindow.isDestroyed() &&
        contents === productWindow.webContents
      ) {
        return details?.mediaType === "audio";
      }
      return false;
    },
  );
  // Before any window exists, so the first write of the session already has
  // somewhere to go. Subscribing once is enough: the broadcast walks whatever
  // windows are open at the moment a change is noted, so a window opened later
  // is covered without re-subscribing.
  startDataChangeBroadcast();
  // Armed with it, and for the same reason: the probe's verdict is published
  // ~0.6s after the ready status, and a window that opened first must still
  // hear it.
  startCompanionStatusBroadcast();
  // Armed beside it, for the same reason: a vault open applies its agent
  // binding without the renderer asking, and a studio already on screen must
  // hear that the agent changed.
  startCompanionHarnessBroadcast();
  startCompanionSessionBroadcast();
  // Published before it is awaited, so a rig that calls `bootForE2e` while the
  // product's own boot is still loading joins that window instead of opening a
  // second one.
  // The choice has to be hydrated before the first window asks for a status:
  // the renderer calls companion:ensure on mount, and a lazy probe there would
  // race the answer.
  windowReady = (async () => {
    await Promise.all([
      harness.loadHarnessSelection(),
      phone.initPhoneMachineState(),
      // Run alongside the other boot reads so any fresh seed or untouched
      // showcase upgrade finishes before the window reads `themes/` or starts
      // watching it (steady-state boots read only `theme-state.json`).
      seedShowcaseThemes(),
    ]);
    // Speculatively pre-open the last vault in parallel with window creation so
    // the renderer's initial vaultGetSnapshot() has data on first mount.
    void vault.preopenLastVault();
    return createWindow();
  })();
  void windowReady;
  // The rate is read on a clock, not on a draw, so it is armed once here rather
  // than wherever a card happens to be rendered.
  startFxRefreshLoop();
  // The feed is read on a clock as well as at launch: a release published while
  // the studio is open has to reach the operator without a click. Armed beside
  // the other loops, once, on the product's own cadence — the rig moves the
  // interval through the seam, and only the rig does.
  //
  // Two more pushes ride the same channels: the download's progress, and the
  // decision that changes when the installer finishes downloading. Neither has a
  // renderer call to answer — the operator did not ask for the download, so no
  // promise is waiting to resolve — which is why they are pushed to every window
  // rather than returned from an invoke.
  setUpdateDecisionListener((decision) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send("update:decision", decision);
    }
  });
  setUpdateProgressListener((progress) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send("update:progress", progress);
    }
  });
  startUpdateWatch(announceUpdateNews, { intervalMs: E2E.updatePollMs });
});

app.on("window-all-closed", () => {
  if (!isQuitting && phone.shouldKeepInTray() && appTray) return;
  // The phone door must not outlive the window when tray persistence is off.
  // On Windows quit() would stop it in before-quit anyway; on macOS the app
  // stays alive with no window, and a listener nobody can see is avoided.
  void phone.stopPhone();
  if (process.platform !== "darwin") app.quit();
});

/**
 * How long the shutdown chain may take before the app gives up and exits.
 *
 * The chain stops harnesses, the MCP doors and the phone door. `stopMcp` waits
 * for every open socket, and a long-running agent `tools/call` can hold one
 * open indefinitely — so the old chain, which had no deadline, could leave the
 * app running with no window after the operator quit. Eight seconds is well
 * past a normal shutdown and short enough that a stuck door reads as "it
 * closed" rather than "it hung".
 */
const QUIT_DEADLINE_MS = 8_000;

/**
 * Guards a second quit request. The first one is already draining; a second one
 * is the operator insisting, and it exits at once rather than waiting again.
 */
let quitStarted = false;

app.on("before-quit", (event) => {
  isQuitting = true;
  destroyTray();
  if (quitStarted) {
    app.exit(0);
    return;
  }
  event.preventDefault();
  quitStarted = true;
  const deadline = setTimeout(() => app.exit(0), QUIT_DEADLINE_MS);
  void harness
    .shutdownHarnesses()
    .finally(() => stopMcp())
    .finally(() => phone.stopPhone())
    .finally(() => voice.shutdownVoiceService())
    .finally(() => {
      // Every open domain book is released before the process goes: a WAL file
      // left behind by a connection nobody closed is one SQLite has to recover
      // on the next launch, and on Windows a handle can hold a lock past exit.
      try {
        vault.releaseVaultHandles();
      } catch {
        // A failed release must not stop the quit it is part of.
      }
      clearTimeout(deadline);
      app.exit(0);
    });
});

app.on("activate", () => {
  if (productWindow && !productWindow.isDestroyed()) {
    showProductWindow();
  } else if (BrowserWindow.getAllWindows().length === 0) {
    void createWindow();
  }
});
