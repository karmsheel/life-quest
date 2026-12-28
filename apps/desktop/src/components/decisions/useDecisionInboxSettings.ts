import { useState } from "react";
import {
  DEFAULT_DECISION_INBOX_SETTINGS,
  type DecisionInboxSettings,
} from "@lifequest/vault-core/pure";
import { useVault } from "@/state/VaultProvider";

/**
 * Shared state for `settings.decisionInbox`, used by both Settings › Decisions
 * and the inline Auto-open toggle in the Decisions sheet header.
 *
 * Each write sends the whole `decisionInbox` object because the vault engine
 * replaces the field with what the patch contains rather than merging into it.
 * While a write is in flight, `optimistic` holds the requested thumb position
 * so the switch does not snap back and jump forward.
 */
export function useDecisionInboxSettings() {
  const { snapshot, updateSettings } = useVault();
  const saved: DecisionInboxSettings =
    snapshot?.settings.decisionInbox ?? DEFAULT_DECISION_INBOX_SETTINGS;

  const [optimistic, setOptimistic] = useState<DecisionInboxSettings | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const current = optimistic ?? saved;

  async function toggle(field: keyof DecisionInboxSettings, next: boolean) {
    const patch = { ...current, [field]: next };
    setOptimistic(patch);
    setBusy(true);
    setError(null);
    try {
      const result = await updateSettings({ decisionInbox: patch });
      if (!result.ok) {
        setError(result.error);
        setOptimistic(null);
        return;
      }
      setOptimistic(null);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Could not save the decision inbox setting",
      );
      setOptimistic(null);
    } finally {
      setBusy(false);
    }
  }

  return { current, busy, error, toggle };
}
