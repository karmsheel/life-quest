import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import type { AboutRevision, Result } from "@lifequest/vault-core/pure";
import { AboutHistoryPanel } from "@/components/documents/DoctrineHistoryPanel";
import { WingEyebrow } from "@/components/shell/WingEyebrow";
import { LiveMarkdownEditor } from "@/components/documents/LiveMarkdownEditor";
import { api } from "@/lib/ipc";
import { useVault } from "@/state/VaultProvider";
import type { MapCommand } from "@lifequest/vault-core/map";

/**
 * The one note about the operator.
 *
 * It used to live in Settings, behind a tab, which made the sentence agents read
 * on every turn the last thing in the app anyone would find. It is a document,
 * so it lives where documents live: a page inside Documents, under the Daily
 * Journal, at `/documents/about-me`.
 *
 * The note is `.lifequest/about.md`, written through the map's own command
 * (`setAboutMe`) exactly as the Settings field wrote it — only the surface
 * moved. The page writes on its own, the way the journal does: shortly after the
 * operator stops typing and when the pointer leaves the box. There is no Save
 * button, because a note that reaches the companion on the next turn must not
 * depend on remembering to press one.
 */
const AUTOSAVE_MS = 700;

export default function AboutMePage() {
  const { snapshot, refresh, reloadGeneration } = useVault();
  const stored = snapshot?.map?.aboutMe ?? "";

  const [text, setText] = useState(stored);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(stored.length > 0);
  const [error, setError] = useState<string | null>(null);
  const [revisions, setRevisions] = useState<AboutRevision[]>([]);

  const textRef = useRef(text);
  /** What the vault holds, as far as this page knows. */
  const written = useRef(stored);
  textRef.current = text;

  const fetchHistory = useCallback(async (): Promise<AboutRevision[]> => {
    try {
      const historyFn = api().aboutMeHistory;
      if (typeof historyFn !== "function") return [];
      const result = (await historyFn()) as Result<AboutRevision[]> | null;
      if (!result || !result.ok || !Array.isArray(result.value)) return [];
      return result.value;
    } catch {
      return [];
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void fetchHistory().then((items) => {
      if (!cancelled) setRevisions(items);
    });
    return () => {
      cancelled = true;
    };
  }, [fetchHistory, reloadGeneration]);

  // The vault can move under the page — an agent writes `about.md`, or the
  // folder is reopened. A copy that differs from the one this page wrote is the
  // vault's answer, so the box takes it; the page's own save does not, because
  // it lands with the text the box already holds.
  useEffect(() => {
    if (stored === written.current) return;
    // Unsaved typing owns the box: an outside write waits behind it, because
    // the operator's next pause is about to replace that copy anyway.
    if (textRef.current !== written.current) return;
    written.current = stored;
    setText(stored);
    setSaved(stored.length > 0);
    setError(null);
  }, [stored]);

  const flush = useCallback(async () => {
    const body = textRef.current;
    if (body === written.current) return;
    setSaving(true);
    const command: MapCommand = { type: "setAboutMe", text: body };
    const result = await api().mapApply(command);
    setSaving(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    written.current = body;
    setError(null);
    setSaved(true);
    setRevisions(await fetchHistory());
    await refresh();
  }, [fetchHistory, refresh]);

  // The debounce is the page's whole save contract: one write per pause.
  useEffect(() => {
    if (text === written.current) return;
    const timer = window.setTimeout(() => void flush(), AUTOSAVE_MS);
    return () => window.clearTimeout(timer);
  }, [text, flush]);

  // Ctrl/Cmd+S is the same write, for the operator who asks anyway.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "s") return;
      event.preventDefault();
      void flush();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [flush]);

  if (!snapshot) {
    return <p className="muted">No vault open.</p>;
  }

  const status = saving
    ? "Saving…"
    : error
      ? ""
      : text === written.current && saved
        ? "Saved"
        : "Changes save on their own.";

  return (
    <div className="about-page">
      <div className="about-page__layout">
        <header className="about-page__header">
          <p className="library-backlink">
            <Link to="/library">← Back to Library</Link>
          </p>
          <WingEyebrow page="About Me" />
          <h1 className="stub-page__title">About Me</h1>
          <p className="stub-page__desc muted">
            The agent-owned context document your companion reads on every turn
            and updates as your vault grows: who you are, the constraints you
            work under, and the rhythms you keep.
          </p>
        </header>

        {error ? (
          <p className="form-error" role="alert">
            {error}
          </p>
        ) : null}

        <div className="about-page__compose">
          <div
            className="about-page__editor"
            // The pointer leaving the box — for another pane, another app — is
            // the operator stepping away, so the note is written then rather than
            // at the end of the debounce. Moving between paragraphs stays inside.
            onBlur={(event) => {
              if (event.currentTarget.contains(event.relatedTarget)) return;
              void flush();
            }}
          >
            <LiveMarkdownEditor
              testId="about-me-editor"
              value={text}
              onChange={setText}
              slug="about-me"
              ariaLabel="About me"
              placeholder="Who you are, constraints, rhythms, preferences…"
              autoFocusEmpty
            />
          </div>
          <div className="about-page__footer">
            <p
              className="about-page__status muted"
              data-testid="about-me-status"
              role="status"
            >
              {status}
            </p>
          </div>
          <AboutHistoryPanel revisions={revisions} />
        </div>
      </div>
    </div>
  );
}
