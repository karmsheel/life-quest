import { useState } from "react";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { SettingsSection } from "@/components/ui/SettingsSection";
import { WhatsNewDialog } from "@/components/shell/WhatsNewDialog";
import { api } from "@/lib/ipc";
import {
  curatedRelease,
  normalizeVersion,
  releaseForVersion,
  releaseFromNotes,
} from "@/lib/whats-new";
import { useUpdate } from "@/state/UpdateProvider";

/**
 * Updates: what this build is, and what the feed last said.
 *
 * The cadence is the app's own: a check at launch, and main's watch every hour
 * after that, so a release published while the studio is open turns up here (and
 * as the update band) without anyone asking. This page does not add another poller. What
 * it adds is a "Check now", which is the operator asking by hand, so it passes
 * `force` and re-reads the feed instead of replaying the session's answer.
 *
 * The feed is public, so there is no token to configure here: the check is one
 * anonymous read. The Developer page is where the upgrade affordance itself can
 * be previewed without publishing anything.
 */
export function SettingsUpdates() {
  const { current, phase, decision, error, refresh } = useUpdate();
  const [whatsNewOpen, setWhatsNewOpen] = useState(false);
  const offering = decision?.state === "available";

  // What the "What's new" control can honestly show: the offered release when
  // one is waiting, otherwise the notes for the build actually running.
  const release = offering
    ? releaseForVersion(decision.latest, {
        notes: decision.notes,
        publishedAt: decision.publishedAt,
        releaseUrl: decision.releaseUrl,
        title: decision.title,
      })
    : decision?.state === "current"
      ? curatedRelease(current, decision.releaseUrl) ??
        releaseFromNotes(current, decision.notes ?? "", {
          title: decision.title ?? null,
          publishedAt: decision.publishedAt ?? null,
          releaseUrl: decision.releaseUrl,
        })
      : curatedRelease(current);

  const summary = (() => {
    if (phase === "checking") return "Checking GitHub for a newer release…";
    if (error) return error;
    if (!decision) return "No answer from the update feed yet.";
    if (decision.state === "available") {
      return decision.downloaded
        ? `LifeQuest ${decision.latest} is downloaded — restart to update (you are on v${current}).`
        : `LifeQuest ${decision.latest} is downloading (you are on v${current}).`;
    }
    if (decision.state === "current") {
      return `Up to date — v${current} is the newest release.`;
    }
    return decision.error;
  })();

  return (
    <SettingsSection
      icon={<RefreshCw size={16} />}
      title="Updates"
      subtitle={`LifeQuest v${current} · checked from GitHub Releases`}
    >
      <p
        className={
          offering
            ? "settings-hermes__probe settings-hermes__probe--ok"
            : "settings-hermes__probe"
        }
        role="status"
        data-update-summary={decision?.state ?? phase}
      >
        {summary}
      </p>

      <div className="settings-hermes__actions">
        <Button
          type="button"
          variant="outline"
          disabled={phase === "checking"}
          aria-label="Check for updates now"
          onClick={() => void refresh({ force: true })}
        >
          {phase === "checking" ? "Checking…" : "Check now"}
        </Button>
        {release ? (
          <Button
            type="button"
            variant="outline"
            aria-label={
              offering
                ? `What's new in LifeQuest ${decision.latest}`
                : `What's new in LifeQuest ${normalizeVersion(current)}`
            }
            className="settings-updates__whats-new"
            onClick={() => setWhatsNewOpen(true)}
          >
            What's new
          </Button>
        ) : null}
        {offering ? (
          <Button
            type="button"
            variant="outline"
            aria-label="Open the release page"
            onClick={() => void api().updateOpenReleasePage(decision.releaseUrl)}
          >
            Release page
          </Button>
        ) : null}
      </div>

      <p className="settings-card__desc">
        The release feed is public, so this check holds no token and nothing is
        stored for it. LifeQuest asks at launch and then every hour while it is
        open, so a new release is reported without a click;{" "}
        <em>Check now</em> — like the version number under the rail's lockup — is you
        asking by hand.
      </p>

      <WhatsNewDialog
        open={whatsNewOpen && release !== null}
        release={release}
        kicker={
          offering
            ? `What's new in LifeQuest ${decision.latest}`
            : `LifeQuest v${normalizeVersion(current)}`
        }
        stamp={offering ? "Next release" : "Release"}
        onClose={() => setWhatsNewOpen(false)}
        {...(release?.releaseUrl
          ? {
              onAllReleases: () => {
                const url = release.releaseUrl;
                if (url) void api().updateOpenReleasePage(url);
              },
            }
          : {})}
      />
    </SettingsSection>
  );
}
