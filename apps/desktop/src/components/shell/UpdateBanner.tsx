import { useCallback, useEffect, useState } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { useUpdate } from "@/state/UpdateProvider";

/**
 * The one row that says an update is *ready* — downloaded, verified, waiting for
 * a restart — with the one button that takes it.
 *
 * This is the shape the operator asked for after comparing the studio's update
 * with Cloudroom's: a slim band at the top of the page, one accent button, one
 * cross. Not a modal, because nothing here needs an answer before the app can be
 * used; not a second confirmation, because the button's own words are the
 * question. The rail's build number stays the quiet, always-available way to ask
 * about updates; this band exists only while there is something to do.
 *
 * What it does not do is draw itself before the bytes are on disk. A release
 * that is still downloading is the rail's glowing chip and its dialog; announcing
 * "restart to update" over a download that could still fail would be a promise
 * the app cannot keep. `downloaded` is the difference, and it is main's answer,
 * not a guess from the progress figure.
 *
 * The cross snoozes, and snoozing is remembered per version for eight hours: a
 * dismissal that died with the window would be a band that comes back every
 * launch, which is the nagging the old quiet rail was built to avoid. A newer
 * release, or the same one tomorrow, is news again.
 */
const SNOOZE_KEY = "lifequest-update-banner-dismissed";
const SNOOZE_MS = 8 * 60 * 60_000;

type Snooze = { version: string; at: number };

function readSnooze(): Snooze | null {
  try {
    const raw = window.localStorage.getItem(SNOOZE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<Snooze>;
    if (typeof parsed.version !== "string" || typeof parsed.at !== "number") {
      return null;
    }
    return { version: parsed.version, at: parsed.at };
  } catch {
    return null;
  }
}

export function UpdateBanner() {
  const { shown, installing, install, installError } = useUpdate();
  const [snooze, setSnooze] = useState<Snooze | null>(readSnooze);

  const latest = shown?.state === "available" ? shown.latest : null;
  const downloaded =
    shown?.state === "available" ? shown.downloaded : false;

  // The snooze is a timestamp, so a window left open past it has to re-evaluate
  // rather than stay quiet until the next launch. A minute is the coarsest clock
  // that still brings the band back inside the hour it promises.
  useEffect(() => {
    if (!snooze) return;
    const timer = window.setInterval(() => {
      if (Date.now() - snooze.at >= SNOOZE_MS) setSnooze(readSnooze());
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [snooze]);

  const dismiss = useCallback(() => {
    if (!latest) return;
    const next = { version: latest, at: Date.now() };
    setSnooze(next);
    try {
      window.localStorage.setItem(SNOOZE_KEY, JSON.stringify(next));
    } catch {
      // A window with no storage still dismisses; it just forgets on restart.
    }
  }, [latest]);

  if (!latest || !downloaded) return null;
  if (snooze?.version === latest && Date.now() - snooze.at < SNOOZE_MS) {
    return null;
  }

  return (
    <div
      className="update-banner"
      role="status"
      data-update-banner={latest}
    >
      <span className="update-banner__dot" aria-hidden="true" />
      <p className="update-banner__text">
        <strong>LifeQuest {latest} is ready.</strong> Restart to update — the
        studio reopens on the new version.
      </p>
      {installError ? (
        <p className="update-banner__error form-error" role="alert">
          {installError}
        </p>
      ) : null}
      <Button
        variant="primary"
        className="update-banner__action"
        disabled={installing}
        onClick={() => void install()}
      >
        {installing ? "Restarting…" : "Restart to update"}
      </Button>
      <button
        type="button"
        className="update-banner__dismiss"
        aria-label="Dismiss the update notice"
        onClick={dismiss}
      >
        <X size={14} aria-hidden="true" />
      </button>
    </div>
  );
}
