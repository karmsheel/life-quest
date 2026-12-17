/**
 * E2E harness for the "what's new" sheet (driven by `whats-new.electron.mjs`).
 *
 * The real dialog, the real notes renderer, the real CSS and the real curated
 * entry for the running build — with the harness's own reopen door in the page
 * behind it, mirroring the doors the app ships (Settings → Updates → What's new
 * and the version number's popup) so the rig can open the panel a second time
 * after Escape without mounting the whole app.
 *
 * The app version is read from the app's own `package.json`, the same file the
 * update check compares against, so a release bump moves the harness with the
 * product rather than breaking it. If a version has no curated entry yet, the
 * fallback is a parsed release body: the panel's other source, not a mock.
 */
import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { version as appVersion } from "../package.json";
import { WhatsNewDialog } from "@/components/shell/WhatsNewDialog";
import {
  curatedRelease,
  releaseFromNotes,
  type WhatsNewRelease,
} from "@/lib/whats-new";
import "@/styles/global.css";

const FALLBACK_NOTES = `What's new in ${appVersion}

${appVersion} is the release this harness is drawing. The curated entry would sit above the feed body, but this build has none yet.

- **The panel reads the release, not the installer.** Notes arrive as sections and items.
- **The cover is drawn, not photographed.** Contours and a trail in the brand ink.
- **The way out is one control.** Got it dismisses; All releases is the secondary door.

Verifying your download

| Asset | Size |
|-------|------|
| \`LifeQuest-${appVersion}-setup.exe\` | 1 |
`;

const release: WhatsNewRelease =
  curatedRelease(appVersion) ??
  releaseFromNotes(appVersion, FALLBACK_NOTES, {
    publishedAt: "2026-11-30T10:18:59Z",
    releaseUrl: "https://github.com/karmsheel/life-quest/releases",
  }) ??
  (() => {
    throw new Error(`No release copy could be built for ${appVersion}`);
  })();

function Harness() {
  const [open, setOpen] = useState(true);
  const [closes, setCloses] = useState(0);

  useEffect(() => {
    (window as unknown as { __whatsNewHarnessReady?: boolean }).__whatsNewHarnessReady =
      true;
  }, []);

  return (
    <div className="harness-page" data-harness-page="">
      <p>What's new harness — the panel is the product.</p>
      <button id="reopen" type="button" onClick={() => setOpen(true)}>
        Reopen
      </button>
      <span id="close-count" aria-hidden="true">
        {closes}
      </span>
      <WhatsNewDialog
        open={open}
        release={release}
        kicker={`Updated to v${appVersion}`}
        onClose={() => {
          setOpen(false);
          setCloses((value) => value + 1);
        }}
        onAllReleases={() => {
          (window as unknown as { __allReleases: number }).__allReleases += 1;
        }}
      />
    </div>
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("#root missing from whats-new.html");

createRoot(root).render(
  <StrictMode>
    <Harness />
  </StrictMode>,
);
