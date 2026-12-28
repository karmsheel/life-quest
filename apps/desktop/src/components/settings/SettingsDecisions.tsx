import { Inbox } from "lucide-react";
import { SettingsRow } from "@/components/ui/SettingsRow";
import { SettingsSection } from "@/components/ui/SettingsSection";
import { Toggle } from "@/components/ui/Toggle";
import { useDecisionInboxSettings } from "@/components/decisions/useDecisionInboxSettings";

/**
 * How the Decisions inbox interrupts the operator.
 *
 * The inbox is where proposals the companion files are approved, and both
 * switches are about it moving on its own. They write straight through
 * `updateSettings` via `useDecisionInboxSettings` — the preference lives in
 * the vault's settings file, so it follows the vault rather than one window's
 * storage and stays in sync with the inline Auto-open switch on the Decisions
 * sheet header.
 */
export function SettingsDecisions() {
  const { current, busy, error, toggle } = useDecisionInboxSettings();

  return (
    <SettingsSection
      icon={<Inbox size={16} />}
      title="Decisions"
      subtitle="How the inbox interrupts you"
      banner={
        error ? (
          <p className="form-error" role="alert" data-testid="settings-decision-error">
            {error}
          </p>
        ) : undefined
      }
    >
      <div className="settings-decisions">
        <SettingsRow
          label="Open for a new decision"
          description="The inbox opens over the page the moment the companion files a proposal, so it can be approved without leaving what you were doing. Decisions already waiting when the app starts do not open it: they were not filed while you were working."
          action={
            <span data-testid="settings-decision-auto-open">
              <Toggle
                label="Open the decisions inbox for a new decision"
                checked={current.autoOpen}
                disabled={busy}
                onChange={(next) => void toggle("autoOpen", next)}
              />
            </span>
          }
        />
        <SettingsRow
          label="Close after the last decision"
          description="Answering the last pending proposal closes the inbox and hands the page back exactly where you left it, so approving the queue does not leave a sheet covering the work you went back to."
          action={
            <span data-testid="settings-decision-auto-close">
              <Toggle
                label="Close the decisions inbox after the last decision"
                checked={current.autoClose}
                disabled={busy}
                onChange={(next) => void toggle("autoClose", next)}
              />
            </span>
          }
        />
      </div>
    </SettingsSection>
  );
}
