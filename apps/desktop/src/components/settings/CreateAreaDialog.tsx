import { useEffect, useId } from "react";
import { createPortal } from "react-dom";
import { Button } from "@/components/ui/Button";

export type CreateAreaDialogProps = {
  open: boolean;
  name: string;
  error: string | null;
  creating: boolean;
  onNameChange: (value: string) => void;
  onCreate: () => void;
  onCancel: () => void;
};

/**
 * The name-and-Enter popup behind Settings → Areas' top button.
 *
 * Like the app's confirm dialog this is portalled to `document.body`: the
 * settings sheet is a positioned, scrolling column, so a `position: fixed`
 * card rendered inside it would be trapped in that stacking context and could
 * be clipped by the sheet's own scroller. The window's stack is the one a
 * modal promise needs.
 *
 * It asks for exactly one thing — a name. The field has the focus on open and
 * the form's submit is what Enter reaches; Create is the same submit as a
 * button for the pointer. A failed write keeps the popup open so the name and
 * the vault's error stay visible.
 */
export function CreateAreaDialog({
  open,
  name,
  error,
  creating,
  onNameChange,
  onCreate,
  onCancel,
}: CreateAreaDialogProps) {
  const titleId = useId();

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      onCancel();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onCancel]);

  if (!open) return null;

  return createPortal(
    <div
      className="create-area-backdrop"
      role="presentation"
      // Clicking away is a cancel, never a create.
      onClick={(e) => {
        if (e.target === e.currentTarget && !creating) onCancel();
      }}
    >
      <div
        className="create-area-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onCreate();
          }}
        >
          <h2 className="create-area-dialog__title" id={titleId}>
            Create area
          </h2>
          <p className="create-area-dialog__hint muted">
            Name it, then press Enter.
          </p>
          <label className="field create-area-dialog__field">
            <span>Name</span>
            <input
              autoFocus
              type="text"
              required
              value={name}
              onChange={(e) => onNameChange(e.target.value)}
              placeholder="e.g. Woodworking"
              disabled={creating}
            />
          </label>
          {error ? (
            <p className="form-error" role="alert">
              {error}
            </p>
          ) : null}
          <div className="create-area-dialog__actions">
            <Button variant="outline" disabled={creating} onClick={onCancel}>
              Cancel
            </Button>
            <Button
              type="submit"
              variant="primary"
              disabled={creating || !name.trim()}
            >
              {creating ? "Creating…" : "Create"}
            </Button>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  );
}
