import { useEffect, useMemo, useRef, useState } from "react";
import { Link2, X } from "lucide-react";
import type {
  DailyNoteIndexEntry,
  DoctrineSourceRef,
} from "@lifequest/vault-core/pure";
import { api } from "@/lib/ipc";
import { useVault } from "@/state/VaultProvider";
import { formatSourceRefLabel } from "./define-meta";

export type DoctrineSourcePickerProps = {
  value: DoctrineSourceRef | null;
  onChange: (next: DoctrineSourceRef | null) => void;
  disabled?: boolean;
};

/**
 * Lightweight provenance picker attached to a doctrine save: lets the operator
 * link the revision to a recent Daily Journal entry or Review in one click.
 */
export function DoctrineSourcePicker({
  value,
  onChange,
  disabled = false,
}: DoctrineSourcePickerProps) {
  const { snapshot } = useVault();
  const [open, setOpen] = useState(false);
  const [notes, setNotes] = useState<DailyNoteIndexEntry[]>([]);
  const [loadedNotes, setLoadedNotes] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open || loadedNotes) return;
    let cancelled = false;
    void (async () => {
      try {
        const listFn = api().dailyNoteList;
        if (typeof listFn !== "function") {
          if (!cancelled) setLoadedNotes(true);
          return;
        }
        const res = await listFn();
        if (!cancelled && res && res.ok && Array.isArray(res.value)) {
          setNotes(res.value.filter((n) => !n.error).slice(0, 8));
        }
      } catch {
        // Non-critical convenience picker
      } finally {
        if (!cancelled) setLoadedNotes(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, loadedNotes]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const recentReviews = useMemo(() => {
    const list = snapshot?.reviews ?? [];
    return [...list]
      .sort((a, b) => b.period.localeCompare(a.period))
      .slice(0, 8);
  }, [snapshot?.reviews]);

  if (value) {
    return (
      <span className="define-source-selected" data-testid="define-source-selected">
        <Link2 size={12} aria-hidden />
        <span>{formatSourceRefLabel(value)}</span>
        <button
          type="button"
          className="define-source-selected__clear"
          aria-label="Remove linked source"
          disabled={disabled}
          onClick={() => onChange(null)}
        >
          <X size={11} aria-hidden />
        </button>
      </span>
    );
  }

  return (
    <div className="define-source-picker" ref={rootRef}>
      <button
        type="button"
        className="define-source-picker__btn"
        data-testid="define-source-picker-toggle"
        disabled={disabled}
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => setOpen((prev) => !prev)}
      >
        <Link2 size={12} aria-hidden />
        <span>Link journal / review</span>
      </button>

      {open ? (
        <div
          className="define-source-picker__menu"
          role="menu"
          data-testid="define-source-picker-menu"
        >
          <div className="define-source-picker__group">
            <div className="define-source-picker__heading">Daily Journals</div>
            {notes.length === 0 ? (
              <p className="define-source-picker__empty muted">No journal entries yet.</p>
            ) : (
              notes.map((entry) => {
                const ref: DoctrineSourceRef = {
                  type: "daily-note",
                  date: entry.date,
                };
                return (
                  <button
                    key={entry.date}
                    type="button"
                    role="menuitem"
                    className="define-source-picker__option"
                    onClick={() => {
                      onChange(ref);
                      setOpen(false);
                    }}
                  >
                    <span>{formatSourceRefLabel(ref)}</span>
                    <span className="define-source-picker__meta">{entry.date}</span>
                  </button>
                );
              })
            )}
          </div>

          <div className="define-source-picker__group">
            <div className="define-source-picker__heading">Reviews</div>
            {recentReviews.length === 0 ? (
              <p className="define-source-picker__empty muted">No reviews yet.</p>
            ) : (
              recentReviews.map((rev) => {
                const ref: DoctrineSourceRef = {
                  type: "review",
                  cadence: rev.cadence,
                  period: rev.period,
                };
                return (
                  <button
                    key={`${rev.cadence}-${rev.period}`}
                    type="button"
                    role="menuitem"
                    className="define-source-picker__option"
                    onClick={() => {
                      onChange(ref);
                      setOpen(false);
                    }}
                  >
                    <span>{formatSourceRefLabel(ref)}</span>
                  </button>
                );
              })
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
