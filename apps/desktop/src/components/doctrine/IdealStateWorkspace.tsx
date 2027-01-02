import {
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { Trash2 } from "lucide-react";
import type { IdealStateDocument } from "@lifequest/vault-core";
import { LiveMarkdownEditor } from "@/components/documents/LiveMarkdownEditor";
import { WingEyebrow } from "@/components/shell/WingEyebrow";
import { Button } from "@/components/ui/Button";
import { useConfirm } from "@/components/ui/useConfirm";
import { api } from "@/lib/ipc";
import { asHeld, sameNote } from "@/lib/note-body";

const AUTOSAVE_DELAY_MS = 700;

type WriteOutcome = "saved" | "refused" | "failed";

type Draft = {
  key: number;
  id: string | null;
  title: string;
  body: string;
};

function sameTitle(a: string, b: string): boolean {
  return a.trim() === b.trim();
}

export type IdealStateSceneEditorProps = {
  /** Scene id to open, or `null` to start a fresh untitled draft. */
  docId: string | null;
  /** Increment to force opening a fresh blank draft even when already on `null`. */
  newDraftTick: number;
  onCreated: (doc: IdealStateDocument) => void;
  onSaved: () => void;
  onDeleted: (deletedId: string) => void;
};

/**
 * Autosaving editor for one Ideal State freeform scene, embedded inside the
 * unified Vision page. Keeps the exact title + LiveMarkdownEditor contract and
 * testids (`ideal-state-title`, `ideal-state-editor`, `ideal-state-status`).
 */
export function IdealStateSceneEditor({
  docId,
  newDraftTick,
  onCreated,
  onSaved,
  onDeleted,
}: IdealStateSceneEditorProps) {
  const { ask, dialog } = useConfirm();
  const [selectedId, setSelectedId] = useState<string | null>(docId);
  const [title, setTitle] = useState("");
  const [savedTitle, setSavedTitle] = useState("");
  const [body, setBody] = useState("");
  const [savedBody, setSavedBody] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [loading, setLoading] = useState(docId !== null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refused, setRefused] = useState<Draft | null>(null);

  const titleRef = useRef<HTMLInputElement | null>(null);
  const loadToken = useRef(0);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const unsaved = useRef<Draft | null>(null);
  const active = useRef<{ key: number; id: string | null }>({ key: 0, id: null });
  const draftKey = useRef(0);

  const openBlank = useCallback(() => {
    const key = ++draftKey.current;
    active.current = { key, id: null };
    loadToken.current += 1;
    unsaved.current = null;
    setSelectedId(null);
    setTitle("");
    setSavedTitle("");
    setBody("");
    setSavedBody("");
    setRefused(null);
    setError(null);
    setLoaded(true);
    setLoading(false);
    window.setTimeout(() => titleRef.current?.focus(), 0);
  }, []);

  const loadDoc = useCallback(async (id: string) => {
    const token = ++loadToken.current;
    setLoading(true);
    setError(null);
    setRefused(null);
    unsaved.current = null;
    try {
      const result = await api().idealStateGet(id);
      if (token !== loadToken.current) return;
      if (!result.ok) {
        setError(result.error);
        setLoaded(true);
        return;
      }
      const doc = result.value;
      const key = ++draftKey.current;
      active.current = { key, id };
      unsaved.current = null;
      const held = asHeld(doc.bodyMarkdown);
      setSelectedId(id);
      setTitle(doc.title);
      setSavedTitle(doc.title);
      setBody(held);
      setSavedBody(held);
      setLoaded(true);
    } catch (err) {
      if (token !== loadToken.current) return;
      setError(err instanceof Error ? err.message : String(err));
      setLoaded(true);
    } finally {
      if (token === loadToken.current) setLoading(false);
    }
  }, []);

  const writeDraft = useCallback(
    async (draft: Draft): Promise<WriteOutcome> => {
      const run = async (): Promise<WriteOutcome> => {
        setSaving(true);
        try {
          if (draft.id === null) {
            const result = await api().idealStateCreate({
              title: draft.title.trim(),
              bodyMarkdown: draft.body,
            });
            if (!result.ok) {
              setError(result.error);
              setRefused(draft);
              return "refused";
            }
            const created = result.value;
            active.current = { key: draft.key, id: created.id };
            setSelectedId(created.id);
            setSavedTitle(created.title);
            setSavedBody(asHeld(created.bodyMarkdown));
            setError(null);
            setRefused(null);
            onCreated(created);
            return "saved";
          }

          const result = await api().idealStateUpdate(
            draft.id,
            draft.title.trim() === ""
              ? { bodyMarkdown: draft.body }
              : { title: draft.title, bodyMarkdown: draft.body },
          );
          if (!result.ok) {
            setError(result.error);
            setRefused(draft);
            return "refused";
          }
          const written = result.value;
          const writtenBody = asHeld(written.bodyMarkdown);
          setSavedTitle(written.title);
          setSavedBody(writtenBody);
          setBody((current) =>
            sameNote(current, draft.body) && !sameNote(current, writtenBody)
              ? writtenBody
              : current,
          );
          setError(null);
          setRefused(null);
          onSaved();
          return "saved";
        } catch (err) {
          setError(err instanceof Error ? err.message : String(err));
          setRefused(draft);
          return "failed";
        } finally {
          setSaving(false);
        }
      };
      const next = queue.current.then(run, run);
      queue.current = next.then(
        () => undefined,
        () => undefined,
      );
      return next;
    },
    [onCreated, onSaved],
  );

  const flush = useCallback(async (): Promise<WriteOutcome> => {
    await queue.current;
    const pending = unsaved.current;
    if (!pending) return "saved";
    const id =
      pending.id ??
      (active.current.key === pending.key ? active.current.id : null);
    const draft: Draft = { ...pending, id };
    if (id === null && draft.title.trim() === "") return "saved";
    unsaved.current = null;
    const outcome = await writeDraft(draft);
    if (outcome !== "saved") unsaved.current = pending;
    return outcome;
  }, [writeDraft]);

  useEffect(() => {
    void (async () => {
      await flush();
      if (docId === null) {
        openBlank();
      } else if (docId !== active.current.id) {
        await loadDoc(docId);
      }
    })();
  }, [docId, newDraftTick, flush, loadDoc, openBlank]);

  useEffect(() => {
    if (!loaded) return;
    const current = active.current;
    const titleDirty = !sameTitle(title, savedTitle);
    const bodyDirty = !sameNote(body, savedBody);
    if (!titleDirty && !bodyDirty) {
      unsaved.current = null;
      return;
    }
    if (current.id === null && title.trim() === "") {
      unsaved.current = null;
      return;
    }
    if (current.id !== null && title.trim() === "" && !bodyDirty) {
      unsaved.current = null;
      return;
    }
    const draft: Draft = { key: current.key, id: current.id, title, body };
    unsaved.current = draft;
    if (
      refused &&
      refused.key === draft.key &&
      sameTitle(refused.title, draft.title) &&
      sameNote(refused.body, draft.body)
    ) {
      return;
    }
    if (saving) return;
    const timer = window.setTimeout(() => {
      void flush();
    }, AUTOSAVE_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [body, flush, loaded, refused, savedBody, savedTitle, saving, title]);

  useEffect(() => () => void flush(), [flush]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        void flush();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [flush]);

  function onRequestDelete() {
    if (!selectedId) return;
    const targetId = selectedId;
    const targetTitle = title.trim() || "Untitled";
    ask({
      title: "Delete Ideal State scene",
      message: `“${targetTitle}” will be removed from Vision & Ideal State and its markdown file deleted from the vault.`,
      confirmLabel: "Delete scene",
      destructive: true,
      run: () => {
        void (async () => {
          setSaving(true);
          try {
            const res = await api().idealStateDelete(targetId);
            if (!res.ok) {
              setError(res.error);
              return;
            }
            onDeleted(targetId);
          } finally {
            setSaving(false);
          }
        })();
      },
    });
  }

  const titleBlank = title.trim() === "";
  const isNew = selectedId === null;
  const dirty = !sameTitle(title, savedTitle) || !sameNote(body, savedBody);
  const status = saving
    ? "Saving…"
    : titleBlank && !isNew
      ? "Add a title to save"
      : titleBlank && isNew
        ? "Give this scene a title"
        : dirty
          ? "Saving…"
          : isNew
            ? "New scene"
            : "Saved";

  return (
    <div className="define-workspace define-workspace--embedded studio-sheet" data-testid="vision-ideal-scene">
      <header className="define-header studio-sheet__head">
        <div className="define-header__left">
          <WingEyebrow page="Ideal State" wing="Vision" />
          <h1 className="studio-sheet__title">
            {title.trim() || "New Ideal State Scene"}
          </h1>
          <p className="studio-sheet__lead">
            A freeform future scene written in your own words. Saves automatically as you write.
          </p>
        </div>
        {selectedId ? (
          <div className="define-header__actions">
            <Button
              variant="outline"
              disabled={saving}
              data-testid="ideal-state-delete-btn"
              onClick={onRequestDelete}
            >
              <Trash2 size={14} aria-hidden />
              <span>Delete</span>
            </Button>
          </div>
        ) : null}
      </header>

      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}

      {loading ? (
        <p className="muted">Loading scene…</p>
      ) : (
        <div
          className="define-scene-compose"
          onBlur={(event) => {
            if (event.currentTarget.contains(event.relatedTarget)) return;
            void flush();
          }}
        >
          <article className="define-paper">
            <div className="define-paper__head">
              <input
                ref={titleRef}
                type="text"
                className="define-paper__title-input"
                data-testid="ideal-state-title"
                placeholder="Give this Ideal State scene a title…"
                aria-label="Document title"
                value={title}
                onChange={(e) => {
                  setTitle(e.target.value);
                  setError(null);
                }}
              />
              <span
                className="define-paper__meta"
                data-testid="ideal-state-status"
                role="status"
              >
                {status}
              </span>
            </div>

            <div className="define-paper__editor">
              <LiveMarkdownEditor
                testId="ideal-state-editor"
                value={body}
                onChange={(next) => {
                  setBody(next);
                  setError(null);
                }}
                slug={`ideal-state-${selectedId ?? "new"}`}
                ariaLabel={
                  titleBlank ? "Ideal state scene" : `Ideal state: ${title}`
                }
                placeholder="Describe this future scene in concrete detail…"
                autoFocusEmpty={!isNew}
              />
            </div>
          </article>
        </div>
      )}

      {dialog}
    </div>
  );
}
