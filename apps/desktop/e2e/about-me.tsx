/**
 * E2E harness page for About Me — the page inside Documents, and the rail row
 * that opens it (`components/shell/nav-items` + `pages/AboutMePage`).
 *
 * The real shell, the real rail, the real page and the real stylesheet render
 * here; only the IPC bridge is stubbed, and it is a *recording* stub. Every
 * method the surface calls is listed, and anything else answers `{ ok: false }`
 * and is NAMED in `aboutMeUnexpectedCalls`, so a page that grows a dependency
 * this rig does not model fails the run loudly instead of rendering a quietly
 * empty editor.
 *
 * ── How this can fail (written before the assertions) ────────────────────────
 *
 *  1. The note is in the wrong place: Documents does not open as a section with
 *     About Me under the Daily Journal, the sub-page is not the row that is lit
 *     on this route, or the Settings sheet still carries an About tab.
 *  2. The page does not load the vault's note: a stored `about.md` opens an
 *     empty box, which reads as "nothing was ever written".
 *  3. There is a Save control, or typing writes nothing without one pressed.
 *  4. The autosave writes the wrong text, writes more than once per pause, or
 *     keeps writing after the box settles.
 *  5. A refused write loses the operator's draft or refuses silently.
 *  6. The status line never says what the page is doing ("Saving…", "Saved").
 *  7. The eyebrow or the heading names something else, so the operator cannot
 *     tell which page they are on.
 *  8. An unmodelled bridge call, or a console error, passes unnoticed.
 *
 * The driver waits on `aboutMeReady`, set after the rail and the editor have
 * painted, so it never samples a half-rendered page.
 */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import type { AboutRevision, MapStoreState, VaultSnapshot } from "@lifequest/vault-core";
import type { HermesSession } from "@/vite-env";
import { AppShell } from "@/components/shell/AppShell";
import { WindowTitleBar } from "@/components/shell/WindowTitleBar";
import AboutMePage from "@/pages/AboutMePage";
import { SETTINGS_SECTIONS } from "@/lib/settings-views";
import { ThemeProvider } from "@/components/theme/ThemeProvider";
import { ChatDockProvider } from "@/state/ChatDockProvider";
import { NavDockProvider } from "@/state/NavDockProvider";
import { VaultProvider } from "@/state/VaultProvider";
import { applyAppSkin } from "./apply-app-skin";
import {
  fail,
  installMockBridge,
  mockHermesSession,
  mockMapState,
  mockVaultSnapshot,
  ok,
} from "./mock-bridge";
import "@/styles/global.css";

// The app's own skin first: this rig judges the page the operator sees, so it
// has to paint in the palette they run rather than in the base tokens.
const query = new URLSearchParams(location.search);
const requestedSkin = query.get("skin");
const requestedMode = query.get("mode") === "light" ? "light" : "dark";
try {
  localStorage.setItem("lifequest-theme", requestedMode);
} catch {
  /* ignore */
}
const skinName = applyAppSkin(requestedMode, requestedSkin);

type AboutWrite = { text: string; shown: string | null };

type HarnessWindow = Window & {
  aboutMeReady?: boolean;
  aboutMeSkin?: string;
  aboutMeSeed?: string;
  aboutMeStored?: () => string;
  aboutMeWrites?: AboutWrite[];
  aboutMeUnexpectedCalls?: string[];
  aboutMeFailWrite?: boolean;
  aboutMeGoto?: (path: string) => void;
  aboutMePath?: string;
  aboutMeSettingsIds?: string[];
};

const harness = window as HarnessWindow;

harness.aboutMeSeed = "I keep mornings slow and nights quiet.";
harness.aboutMeWrites = [];
harness.aboutMeUnexpectedCalls = [];
harness.aboutMeFailWrite = false;
harness.aboutMeSettingsIds = SETTINGS_SECTIONS.map((section) => section.id);

/** What `.lifequest/about.md` holds in this vault. */
let aboutMe = harness.aboutMeSeed;
const aboutHistory: AboutRevision[] = [];
harness.aboutMeStored = () => aboutMe;

const SESSION: HermesSession = mockHermesSession({
  preview: "About Me rig",
});

/**
 * The map store, as the page reads it. Only `aboutMe` is the subject here — the
 * page names no other field — so the rest is the empty store the type allows.
 */
function store(): MapStoreState {
  return mockMapState({ aboutMe });
}

function snapshot(): VaultSnapshot {
  return mockVaultSnapshot({
    lifequest: {
      schemaVersion: 1,
      id: "harness-vault",
      name: "About Me Rig",
      createdAt: "2026-01-01T00:00:00.000Z",
    },
    map: store(),
  });
}

installMockBridge(
  {
    vaultGetSnapshot: () => ok(snapshot()),
    aboutMeHistory: () => Promise.resolve(ok(aboutHistory.slice())),
    companionSessionsList: () => ok([{ ...SESSION }]),
    /**
     * The map's write, as the vault's own command does it: `setAboutMe` replaces
     * the note and the answer is the whole snapshot again. The text the box was
     * showing is recorded beside the text that was sent, because "the note that
     * was written is the note on screen" is the claim.
     */
    mapApply: (command) => {
      if (command.type !== "setAboutMe" || typeof command.text !== "string") {
        return fail(`unmodelled map command: ${String(command.type)}`);
      }
      const shown =
        document.querySelector('[data-testid="about-me-editor-input"]') === null
          ? (document.querySelector(".about-page .note-live")?.textContent ?? "").trim()
          : null;
      harness.aboutMeWrites?.push({ text: command.text, shown });
      if (harness.aboutMeFailWrite) {
        return fail("The vault refused the write");
      }
      if (command.text !== aboutMe) {
        aboutHistory.unshift({
          id: `rev-${aboutHistory.length + 1}`,
          savedAt: new Date().toISOString(),
          previousBodyMarkdown: aboutMe,
          bodyMarkdown: command.text,
          note: command.note ?? null,
          source: "save",
          actor: { type: "user" },
        });
      }
      aboutMe = command.text;
      return ok(snapshot());
    },
  },
  {
    onUnexpectedCall: (name) => {
      harness.aboutMeUnexpectedCalls?.push(name);
    },
  },
);

const root = document.getElementById("root");
if (!root) throw new Error("#root missing from about-me.html");

function RouterControl() {
  const navigate = useNavigate();
  const location = useLocation();
  harness.aboutMeGoto = (path: string) => navigate(path);
  harness.aboutMePath = location.pathname;
  return null;
}

function RigRoutes() {
  return (
    <Routes>
      <Route element={<AppShell />}>
        <Route path="/documents/about-me" element={<AboutMePage />} />
        {/* The library the Documents row opens. The rail's section, not the
            library's content, is what the rail claim measures. */}
        <Route
          path="/documents"
          element={
            <div className="stub-page" data-testid="document-library">
              Documents
            </div>
          }
        />
        <Route
          path="/home"
          element={
            <div className="stub-page" data-testid="away-page">
              Dashboard
            </div>
          }
        />
      </Route>
    </Routes>
  );
}

createRoot(root).render(
  <StrictMode>
    <MemoryRouter initialEntries={["/documents/about-me"]}>
      <RouterControl />
      <ThemeProvider>
        <VaultProvider>
          <ChatDockProvider>
            <NavDockProvider>
              <div className="app-root">
                <WindowTitleBar />
                <div className="app-root__body">
                  <RigRoutes />
                </div>
              </div>
            </NavDockProvider>
          </ChatDockProvider>
        </VaultProvider>
      </ThemeProvider>
    </MemoryRouter>
  </StrictMode>,
);

// The driver waits on this rather than on a timer: the editor is only painted
// after the vault's snapshot resolves.
let settle: () => void = () => {};
const ready = new Promise<void>((resolve) => {
  settle = resolve;
});

const waitForPage = () => {
  const rail = document.querySelector(".nav-rail");
  const box = document.querySelector(".about-page .note-live");
  const heading = document.querySelector(".about-page .stub-page__title");
  if (!rail || !box || !heading) {
    requestAnimationFrame(waitForPage);
    return;
  }
  requestAnimationFrame(() => requestAnimationFrame(() => settle()));
};
requestAnimationFrame(waitForPage);

harness.aboutMeReady = false;
void ready.then(() => {
  harness.aboutMeReady = true;
});
harness.aboutMeSkin = skinName;
