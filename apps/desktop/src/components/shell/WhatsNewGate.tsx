import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/lib/ipc";
import {
  LAST_VERSION_KEY,
  WHATS_NEW_SEEN_KEY,
  curatedRelease,
  normalizeVersion,
  releaseFromNotes,
  shouldAutoShowWhatsNew,
  type WhatsNewRelease,
} from "@/lib/whats-new";
import { useUpdate } from "@/state/UpdateProvider";
import { WhatsNewDialog } from "./WhatsNewDialog";

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // A window with no storage still shows the panel; it just forgets it has.
  }
}

/**
 * The panel that opens once after an update.
 *
 * It lives beside the shell rather than inside the update dialog because it is
 * not an offer: by the time it opens, the new build is already what the
 * operator is using. The trigger is the build number itself — the last version
 * this window ran is kept in local storage, and a launch that finds a newer one
 * opens the release's notes once. A fresh install (no previous version), a
 * downgrade, and a version already read are all silent.
 *
 * The curated copy is what makes this work offline: the panel does not wait for
 * the feed to describe the build it is already running. When a release has no
 * curated entry, the feed's own body is used, and the effect waits for the
 * launch's check to answer before deciding there is nothing to show.
 */
export function WhatsNewGate() {
  const { current, phase, decision } = useUpdate();
  const [release, setRelease] = useState<WhatsNewRelease | null>(null);
  const [open, setOpen] = useState(false);
  const decided = useRef(false);

  useEffect(() => {
    if (decided.current) return;
    const previous = read(LAST_VERSION_KEY);
    const wanted = shouldAutoShowWhatsNew({
      previous,
      current,
      seen: read(WHATS_NEW_SEEN_KEY),
    });

    if (!wanted) {
      decided.current = true;
      write(LAST_VERSION_KEY, current);
      return;
    }

    const curated = curatedRelease(current);
    if (curated) {
      decided.current = true;
      write(LAST_VERSION_KEY, current);
      setRelease(curated);
      setOpen(true);
      return;
    }

    // The launch's check may still be in flight. Until it answers, the panel
    // has no copy; once it has, this effect runs again with the feed's answer.
    if (phase === "checking") return;
    if (decision?.state === "current") {
      const parsed = releaseFromNotes(current, decision.notes ?? "", {
        title: decision.title ?? null,
        publishedAt: decision.publishedAt ?? null,
        releaseUrl: decision.releaseUrl,
      });
      if (!parsed) {
        // The release carried no readable notes and the app ships no curated
        // copy. Do not claim the launch: a later launch (or a later check in
        // this one) can still open the panel once there is something to read,
        // rather than marking this version silently read.
        return;
      }
      decided.current = true;
      write(LAST_VERSION_KEY, current);
      setRelease(parsed);
      setOpen(true);
      return;
    }
    // A failed or unusable check leaves the launch unclaimed for the same
    // reason: the next launch deserves another try at showing the notes.
  }, [current, phase, decision]);

  const close = useCallback(() => {
    setOpen(false);
    write(WHATS_NEW_SEEN_KEY, normalizeVersion(current));
  }, [current]);

  const allReleases = useCallback(() => {
    const url = release?.releaseUrl;
    if (!url) return;
    try {
      void api().updateOpenReleasePage(url);
    } catch {
      // A harness page has no bridge; the button is then simply inert.
    }
  }, [release]);

  return (
    <WhatsNewDialog
      open={open}
      release={release}
      kicker={`Updated to v${normalizeVersion(current)}`}
      onClose={close}
      {...(release?.releaseUrl ? { onAllReleases: allReleases } : {})}
    />
  );
}
