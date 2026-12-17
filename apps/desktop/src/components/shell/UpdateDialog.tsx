import { useEffect, useId, useState } from "react";
import { createPortal } from "react-dom";
import { Button } from "@/components/ui/Button";
import { api } from "@/lib/ipc";
import {
  normalizeVersion,
  releaseForVersion,
  type WhatsNewRelease,
} from "@/lib/whats-new";
import { useUpdate } from "@/state/UpdateProvider";
import { WhatsNewDialog } from "./WhatsNewDialog";

/** Bytes as the operator reads them: one decimal, and the unit that fits. */
function human(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "";
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) return `${mb.toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function percent(downloaded: number, total: number): number | null {
  if (!Number.isFinite(total) || total <= 0) return null;
  return Math.min(100, Math.round((downloaded / total) * 100));
}

type Panel = "offer" | "checking" | "up-to-date" | "error";

/**
 * What the build number opens: the answer to "is there a newer LifeQuest?".
 *
 * One panel for all four answers rather than a popup that only exists when there
 * is something to install. The operator asks by clicking the version number in
 * any state, and a click that opened nothing would be a dead end — so a check
 * that is still running, one that found this build is current, and one that could
 * not answer all report themselves here, in the same place the offer appears.
 *
 * Drawn in a portal on `document.body`, not inside the rail. The rail is a
 * scrolling column inside the shell's grid, and a modal that lives in it would be
 * clipped by its own scroll box on a short window — which is exactly the window a
 * release note needs room in.
 *
 * While the installer is being fetched the popup cannot be dismissed: the
 * download reports itself here, and a dialog that vanished mid-flight would
 * leave the operator with no idea whether it finished. Once it does finish the
 * app is already quitting, which is its own answer.
 */
export function UpdateDialog({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const {
    current,
    phase,
    decision,
    error,
    shown,
    previewing,
    installing,
    progress,
    installError,
    install,
    openReleasePage,
    refresh,
  } = useUpdate();
  const titleId = useId();
  const bodyId = useId();
  // The full What's new reading sheet, opened over this popup from its own
  // door. It is the same sheet the post-update gate and Settings → Updates open:
  // the popup answers "is there a newer LifeQuest?", the sheet answers "what did
  // I get?" and is the one place release notes are read.
  const [whatsNew, setWhatsNew] = useState<{
    release: WhatsNewRelease;
    kicker: string;
    stamp: string;
  } | null>(null);

  // What this opening is showing. An offer always wins: it is the only answer
  // with something to do, and it is replaced in place by the next one if a check
  // lands while the panel is open. Otherwise the launch's check and a manual one
  // share `phase`, which is the truth about whether an answer is still on its way.
  const offer = shown?.state === "available" ? shown : null;
  const view: Panel = offer
    ? "offer"
    : phase === "checking"
      ? "checking"
      : decision?.state === "current"
        ? "up-to-date"
        : "error";

  // The failed check's own words, whichever layer knows them: a transport error
  // arrives as `error`, a decision that cannot be used carries its own.
  const failure =
    error ??
    (decision && (decision.state === "error" || decision.state === "no_release")
      ? decision.error
      : null);

  // Each opening starts clean, and closing the popup takes any sheet it opened
  // with it.
  useEffect(() => {
    if (!open) setWhatsNew(null);
  }, [open]);

  useEffect(() => {
    // While the sheet is over the popup, Escape is the sheet's own way out: its
    // listener closes it and the popup stays underneath.
    if (!open || installing || whatsNew) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, installing, onClose, whatsNew]);

  if (!open) return null;

  const { latest, installer } = offer ?? {
    latest: null,
    installer: null,
  };
  // The offer's own notes, read as the release page wrote them. The curated copy
  // is a fallback only: an offer must describe the release it is offering, not a
  // summary the app happens to ship for a different version.
  const offerNotes = offer
    ? releaseForVersion(offer.latest, {
        notes: offer.notes,
        publishedAt: offer.publishedAt,
        releaseUrl: offer.releaseUrl,
        title: offer.title,
      })
    : null;
  // The full reading sheet this popup may open: the release on offer when one is
  // waiting, otherwise the notes for the build actually running. Both read the
  // same way Settings → Updates labels them, so a release is never described by
  // two different headers depending on the door it came through.
  const done = percent(progress?.downloaded ?? 0, progress?.total ?? 0);

  // The running release's own notes, for the up-to-date panel. The feed's body
  // is used when this build's release is the one it read; otherwise the app's
  // short curated copy describes the build the operator is on. This is what lets
  // "You are up to date" also answer "and what did I just get?" without sending
  // them to GitHub for it.
  const currentNotes =
    view === "up-to-date"
      ? releaseForVersion(
          current,
          decision?.state === "current"
            ? {
                notes: decision.notes ?? "",
                publishedAt: decision.publishedAt ?? null,
                releaseUrl: decision.releaseUrl,
                title: decision.title ?? null,
              }
            : undefined,
        )
      : null;
  const notesRelease = view === "offer" ? offerNotes : currentNotes;
  const notesKicker =
    view === "offer" && latest
      ? `What's new in LifeQuest ${latest}`
      : `LifeQuest v${normalizeVersion(current)}`;
  const notesStamp =
    view === "offer" ? (previewing ? "Preview" : "Next release") : "Release";
  const canOpenWhatsNew =
    notesRelease !== null && (view === "offer" || view === "up-to-date");

  const kicker =
    view === "offer"
      ? previewing
        ? "Preview — not a real release"
        : offer?.downloaded
          ? "Update ready"
          : "Upgrade available"
      : view === "checking"
        ? "Checking for updates"
        : view === "up-to-date"
          ? "Up to date"
          : "Update check failed";
  const kickerKind =
    view === "offer" ? (previewing ? "preview" : "release") : view;

  const dialog = createPortal(
    <div
      className="update-dialog-backdrop"
      role="presentation"
      onClick={(event) => {
        // Clicking away is a dismissal, like the app's other dialogs — and never
        // while the download is running.
        if (event.target === event.currentTarget && !installing) onClose();
      }}
    >
      <div
        className="update-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        data-update-dialog={latest ?? ""}
        data-update-view={view}
      >
        <p className="update-dialog__kicker" data-update-kicker={kickerKind}>
          {kicker}
        </p>
        <h2 className="update-dialog__title" id={titleId}>
          {view === "offer"
            ? `LifeQuest ${latest}`
            : view === "error"
              ? "Could not check for updates"
              : `LifeQuest v${current}`}
        </h2>

        {view === "offer" ? (
          <p className="update-dialog__body" id={bodyId} data-update-body="versions">
            You are running <strong>v{current}</strong>.{" "}
            {previewing ? (
              <>
                This is a local preview of the upgrade popup, drawn by Settings →
                Developer. Nothing is being downloaded and no release is being
                offered.
              </>
            ) : (
              <>
                {installer === null ? (
                  <>
                    This release carries no Windows installer, so it has to be
                    taken from its own page.
                  </>
                ) : offer?.downloaded ? (
                  <>
                    Version <strong>{latest}</strong> is ready to install. LifeQuest
                    closes for a moment while it replaces itself, then reopens on
                    the new version.
                  </>
                ) : (
                  <>
                    Version <strong>{latest}</strong> is downloading in the
                    background. The restart button appears here as soon as it is
                    on disk.
                  </>
                )}
              </>
            )}
          </p>
        ) : view === "checking" ? (
          <p className="update-dialog__body" id={bodyId} data-update-body="checking">
            Asking GitHub for the newest release…
          </p>
        ) : view === "up-to-date" ? (
          <p
            className="update-dialog__body"
            id={bodyId}
            data-update-body="up-to-date"
          >
            You are running <strong>v{current}</strong>. That is the newest
            release — there is nothing to download.
          </p>
        ) : (
          <p className="update-dialog__body" id={bodyId} data-update-body="error">
            {failure ??
              "LifeQuest could not reach the update feed. Try again in a moment."}
          </p>
        )}

        {view === "offer" && installer ? (
          <p className="update-dialog__file">
            {installer.name}
            {installer.size > 0 ? ` · ${human(installer.size)}` : ""}
          </p>
        ) : null}

        {view === "offer" && installer && !offer?.downloaded ? (
          <div className="update-dialog__progress" role="status">
            <div
              className="update-dialog__bar"
              role="progressbar"
              aria-label="Downloading the installer"
              aria-valuemin={0}
              aria-valuemax={100}
              {...(done === null ? {} : { "aria-valuenow": done })}
            >
              <span
                className="update-dialog__bar-fill"
                style={done === null ? { width: "100%" } : { width: `${done}%` }}
              />
            </div>
            <p className="update-dialog__progress-text" data-update-progress={done ?? "unknown"}>
              {done === null
                ? "Downloading the installer…"
                : progress?.total
                  ? `Downloading ${done}% of ${human(progress.total)}…`
                  : `Downloading ${done}%…`}
            </p>
          </div>
        ) : null}

        {offer?.downloadError ? (
          <p className="update-dialog__error form-error" role="alert">
            The update could not be downloaded: {offer.downloadError}. The next
            check tries again.
          </p>
        ) : null}

        {installError ? (
          <p className="update-dialog__error form-error" role="alert">
            {installError}
          </p>
        ) : null}

        <div className="update-dialog__actions">
          {view === "offer" ? (
            <>
              {/* Cancel takes the focus, as in the app's own confirmations: the
                  control that runs a downloaded executable is the irreversible
                  one, so a stray Enter must not reach it. */}
              <Button
                variant="outline"
                autoFocus
                disabled={installing}
                aria-label="Not now"
                onClick={onClose}
              >
                Not now
              </Button>
              {canOpenWhatsNew && notesRelease ? (
                <Button
                  variant="outline"
                  className="update-dialog__whats-new"
                  disabled={installing}
                  aria-label={notesKicker}
                  onClick={() =>
                    setWhatsNew({
                      release: notesRelease,
                      kicker: notesKicker,
                      stamp: notesStamp,
                    })
                  }
                >
                  What's new
                </Button>
              ) : null}
              {installer ? (
                <>
                  <Button
                    variant="outline"
                    aria-label="Open the release page"
                    onClick={() => void openReleasePage()}
                  >
                    Release page
                  </Button>
                  {offer?.downloaded ? (
                    <Button
                      variant="primary"
                      disabled={installing}
                      aria-label="Restart to update"
                      onClick={() => void install()}
                    >
                      {installing ? "Restarting…" : "Restart to update"}
                    </Button>
                  ) : null}
                </>
              ) : (
                // No installer to run — a release published without one, or the
                // Developer preview — so the page is the only thing to offer, and
                // it is offered once.
                <Button
                  variant="primary"
                  aria-label="Open the release page to download"
                  onClick={() => void openReleasePage()}
                >
                  Open release page
                </Button>
              )}
            </>
          ) : view === "checking" ? (
            <Button variant="outline" autoFocus aria-label="Close" onClick={onClose}>
              Close
            </Button>
          ) : (
            <>
              <Button
                variant="outline"
                autoFocus
                aria-label="Close"
                onClick={onClose}
              >
                Close
              </Button>
              {canOpenWhatsNew && notesRelease ? (
                <Button
                  variant="outline"
                  className="update-dialog__whats-new"
                  aria-label={notesKicker}
                  onClick={() =>
                    setWhatsNew({
                      release: notesRelease,
                      kicker: notesKicker,
                      stamp: notesStamp,
                    })
                  }
                >
                  What's new
                </Button>
              ) : null}
              <Button
                variant="primary"
                aria-label={
                  view === "up-to-date"
                    ? "Check for updates again"
                    : "Try the update check again"
                }
                onClick={() => void refresh({ force: true })}
              >
                {view === "up-to-date" ? "Check again" : "Try again"}
              </Button>
            </>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );

  return (
    <>
      {dialog}
      {whatsNew ? (
        <WhatsNewDialog
          open
          release={whatsNew.release}
          kicker={whatsNew.kicker}
          stamp={whatsNew.stamp}
          onClose={() => setWhatsNew(null)}
          {...(whatsNew.release.releaseUrl
            ? {
                onAllReleases: () => {
                  const url = whatsNew.release.releaseUrl;
                  if (!url) return;
                  try {
                    void api().updateOpenReleasePage(url);
                  } catch {
                    // A harness page has no bridge; the button is then simply inert.
                  }
                },
              }
            : {})}
        />
      ) : null}
    </>
  );
}
