import "@/styles/customizations.css";
import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import {
  BookmarkPlus,
  FolderOpen,
  Pencil,
  Plus,
  RotateCcw,
  Upload,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { WingEyebrow } from "@/components/shell/WingEyebrow";
import { THEME_OPTIONS } from "@/components/theme/theme-options";
import {
  useTheme,
  type ThemeHistoryVersion,
} from "@/components/theme/ThemeProvider";
import { StudioFields } from "@/components/theme/studio/StudioFields";
import { AgentPickerCard } from "@/components/customizations/AgentPickerCard";
import { DomainPickerCard } from "@/components/customizations/DomainPickerCard";
import { ReviewLayoutCard } from "@/components/customizations/ReviewLayoutCard";
import { WingSwitcherCard } from "@/components/customizations/WingSwitcherCard";
import { AreaThemesCard } from "@/components/customizations/AreaThemesCard";
import { ExtensionsCatalogSection } from "@/components/customizations/ExtensionsCatalogSection";
import { CustomizePartsAccordion } from "@/components/customizations/CustomizePartsAccordion";
import { CompanionStylingCard } from "@/components/customizations/CompanionStylingCard";
import { ThemeWireframe } from "@/components/customizations/ThemeWireframe";
import { filterSkinsForPreference, resolveSkinPalette } from "@/lib/themes/presets";
import { SHOWCASE_THEMES } from "@/lib/themes/showcase-themes";
import {
  parseThemeFile,
  type ThemeFile,
} from "@/lib/themes/theme-file";

const FILE_SLUG = /^[a-z0-9][a-z0-9-]{1,39}$/;

const GALLERY_FILES = new Set(
  SHOWCASE_THEMES.map((theme) => `${theme.name}.json`),
);

function slugOf(label: string): string {
  return label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32)
    .replace(/-+$/g, "");
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

type Validation =
  | { ok: true; label: string; widgets: number | null }
  | { ok: false; error: string };

function validate(raw: string): Validation {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch (error) {
    return { ok: false, error: `Not JSON: ${messageOf(error)}` };
  }
  const parsed = parseThemeFile(json);
  if (!parsed.ok) return { ok: false, error: parsed.error };
  return {
    ok: true,
    label: parsed.theme.label,
    widgets: parsed.theme.composition?.widgets.length ?? null,
  };
}

function relativeTime(savedAt: string): string {
  const then = Date.parse(savedAt);
  if (Number.isNaN(then)) return "unknown time";
  const seconds = Math.max(0, Math.round((Date.now() - then) / 1000));
  if (seconds < 60) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  if (days < 7) return `${days} d ago`;
  return new Date(then).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

type Editing = {
  file: string;
  raw: string;
  saving: boolean;
  tab: EditorTab;
};

type EditorTab = "fields" | "json";

function themeOfRaw(raw: string): ThemeFile | null {
  try {
    const parsed = parseThemeFile(JSON.parse(raw));
    return parsed.ok ? parsed.theme : null;
  } catch {
    return null;
  }
}

const FEEL_OPTIONS = [
  { value: "compact" as const, label: "Compact" },
  { value: "default" as const, label: "Balanced" },
  { value: "airy" as const, label: "Airy" },
];

export default function CustomizationsPage() {
  const {
    preference,
    setPreference,
    resolved,
    skin,
    skinName,
    setSkin,
    availableSkins,
    paletteOverride,
    material,
    setMaterialOverride,
    themeFiles,
    keptFile,
    effectiveKeptFile,
    themePreview,
    themeError,
    keepThemeFile,
    clearKeptTheme,
    removeThemeFile,
    refreshThemeFiles,
    openThemesFolder,
    readThemeFile,
    writeThemeFile,
    readThemeHistory,
    restoreThemeVersion,
    importTheme,
    setDraftTheme,
    draftDiscarded,
    isModified,
    modificationSummary,
    resetAllOverrides,
    saveCurrentAsTheme,
  } = useTheme();

  const [editing, setEditing] = useState<Editing | null>(null);
  const [creating, setCreating] = useState(false);
  const [savingModified, setSavingModified] = useState(false);
  const [saveThemeLabel, setSaveThemeLabel] = useState("");
  const [draftLabel, setDraftLabel] = useState("");
  const [draftSource, setDraftSource] = useState<"blank" | "current">("blank");
  const [busy, setBusy] = useState(false);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [confirmFile, setConfirmFile] = useState<string | null>(null);
  const [history, setHistory] = useState<ThemeHistoryVersion[] | null>(null);
  const [historyFailed, setHistoryFailed] = useState(false);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [draft, setDraft] = useState<ThemeFile | null>(null);
  const [draftLost, setDraftLost] = useState(false);
  const [saveRefused, setSaveRefused] = useState(false);
  const fieldsTabRef = useRef<HTMLButtonElement | null>(null);
  const jsonTabRef = useRef<HTMLButtonElement | null>(null);
  const refreshedOnMount = useRef(false);

  useEffect(() => {
    if (refreshedOnMount.current) return;
    refreshedOnMount.current = true;
    void refreshThemeFiles();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (confirmFile === null) return;
    if (!themeFiles.some((entry) => entry.file === confirmFile)) {
      setConfirmFile(null);
    }
  }, [confirmFile, themeFiles]);

  const editingFile = editing?.file ?? null;

  useEffect(() => {
    if (editingFile === null) {
      setHistory(null);
      setHistoryFailed(false);
      return;
    }
    let cancelled = false;
    setHistory(null);
    setHistoryFailed(false);
    void readThemeHistory(editingFile).then((versions) => {
      if (cancelled) return;
      if (versions === null) {
        setHistory([]);
        setHistoryFailed(true);
        return;
      }
      setHistory(versions);
    });
    return () => {
      cancelled = true;
    };
  }, [editingFile, readThemeHistory]);

  const discardedRef = useRef(draftDiscarded);
  useEffect(() => {
    if (draftDiscarded === discardedRef.current) return;
    discardedRef.current = draftDiscarded;
    setDraftLost(true);
    setDraft(null);
    setEditing((current) => (current ? { ...current, tab: "json" } : current));
    if (editingFile === null) return;
    let cancelled = false;
    void readThemeFile(editingFile).then((raw) => {
      if (cancelled || raw === null) return;
      setEditing((current) =>
        current && current.file === editingFile ? { ...current, raw } : current,
      );
    });
    return () => {
      cancelled = true;
    };
  }, [draftDiscarded, editingFile, readThemeFile]);

  useEffect(() => () => setDraftTheme(null), [setDraftTheme]);

  const validation = editing === null ? null : validate(editing.raw);
  const visiblePalettes = filterSkinsForPreference(availableSkins, preference);
  const activeEntry = effectiveKeptFile
    ? (themeFiles.find((entry) => entry.file === effectiveKeptFile) ?? null)
    : null;
  const activeThemeLabel = activeEntry ? activeEntry.theme.label : "Default";
  const activePaletteSlug = paletteOverride ?? activeEntry?.theme.palette ?? skinName;

  async function onSaveModifiedTheme() {
    setError(null);
    setStatus(null);
    setBusy(true);
    const result = await saveCurrentAsTheme(saveThemeLabel);
    setBusy(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setSavingModified(false);
    setSaveThemeLabel("");
    setStatus(`Saved and activated ${result.file}.`);
  }

  async function onCreate() {
    setError(null);
    setStatus(null);
    const label = draftLabel.trim();
    if (label.length < 2) {
      setError("Give the theme a name of at least two characters.");
      return;
    }
    const base = slugOf(label);
    if (!FILE_SLUG.test(base)) {
      setError("That name does not make a usable file name — use letters or digits.");
      return;
    }
    let file = `${base}.json`;
    let suffix = 2;
    while (themeFiles.some((entry) => entry.file === file)) {
      file = `${base.slice(0, 30)}-${suffix}.json`;
      suffix += 1;
    }
    let starter: Record<string, unknown>;
    if (draftSource === "current") {
      const source = keptFile ?? themeFiles[0]?.file ?? null;
      if (!source) {
        setError("There is no file to copy yet — start blank instead.");
        return;
      }
      const raw = await readThemeFile(source);
      if (raw === null) return;
      try {
        starter = {
          ...(JSON.parse(raw) as Record<string, unknown>),
          name: base,
          label,
          description: `Created in Customizations, copied from ${source}.`,
        };
      } catch (err) {
        setError(`Could not copy ${source}: ${messageOf(err)}`);
        return;
      }
    } else {
      starter = {
        name: base,
        label,
        description:
          "Created in Customizations. Add palette, layout, components, feel, scene or widgets.",
        material: {
          radius: "soft",
          shadow: "soft",
          typeScale: "default",
          density: "default",
          motion: "calm",
          backdrop: "plain",
        },
      };
    }
    setBusy(true);
    const written = await writeThemeFile(file, JSON.stringify(starter, null, 2));
    setBusy(false);
    if (!written) return;
    setCreating(false);
    setDraftLabel("");
    setStatus(
      `Created ${file}. It previews for 10 seconds — keep it to make it yours.`,
    );
  }

  async function onEdit(file: string) {
    setError(null);
    setStatus(null);
    setDraftLost(false);
    setSaveRefused(false);
    const raw = await readThemeFile(file);
    if (raw === null) return;
    const parsed = themeOfRaw(raw);
    setEditing({ file, raw, saving: false, tab: parsed ? "fields" : "json" });
    setDraft(parsed);
    setDraftTheme(parsed);
  }

  function closeEditor() {
    setDraftTheme(null);
    setDraft(null);
    setDraftLost(false);
    setSaveRefused(false);
    setEditing(null);
  }

  function switchTab(tab: EditorTab): boolean {
    if (!editing || editing.tab === tab) return true;
    if (tab === "json") {
      setEditing({
        ...editing,
        tab,
        raw: draft ? `${JSON.stringify(draft, null, 2)}\n` : editing.raw,
      });
      return true;
    }
    const parsed = themeOfRaw(editing.raw);
    if (!parsed) return false;
    setDraft(parsed);
    setDraftTheme(parsed);
    setEditing({ ...editing, tab: "fields" });
    return true;
  }

  const focusTab = (tab: EditorTab) =>
    (tab === "fields" ? fieldsTabRef : jsonTabRef).current?.focus();

  const onTabKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const target: EditorTab = editing?.tab === "fields" ? "json" : "fields";
    focusTab(switchTab(target) ? target : "json");
  };

  async function onSave() {
    if (!editing || validation === null || !validation.ok) return;
    setEditing({ ...editing, saving: true });
    const written = await writeThemeFile(editing.file, editing.raw);
    if (!written) {
      setEditing({ ...editing, saving: false });
      return;
    }
    setDraftTheme(null);
    setDraft(null);
    setDraftLost(false);
    setStatus(`Saved ${editing.file}.`);
    setEditing(null);
  }

  async function onStudioSave() {
    if (!editing || !draft) return;
    setEditing({ ...editing, saving: true });
    setSaveRefused(false);
    const written = await writeThemeFile(
      editing.file,
      `${JSON.stringify(draft, null, 2)}\n`,
    );
    if (!written) {
      setSaveRefused(true);
      setEditing({ ...editing, saving: false });
      return;
    }
    setDraftTheme(null);
    setDraft(null);
    setDraftLost(false);
    setStatus(`Saved ${editing.file}.`);
    setEditing(null);
  }

  function onDraftChange(next: ThemeFile) {
    setSaveRefused(false);
    setDraft(next);
    setDraftTheme(next);
  }

  async function onImport() {
    setError(null);
    setStatus(null);
    setImporting(true);
    const imported = await importTheme();
    setImporting(false);
    if (!imported) return;
    setStatus(`Imported ${imported.file}.`);
  }

  async function onRestore(id: string) {
    if (!editing) return;
    setError(null);
    setStatus(null);
    setRestoringId(id);
    const restored = await restoreThemeVersion(editing.file, id);
    if (!restored) {
      setRestoringId(null);
      return;
    }
    const raw = await readThemeFile(editing.file);
    if (raw !== null) {
      setEditing((current) =>
        current && current.file === editing.file ? { ...current, raw } : current,
      );
    }
    const versions = await readThemeHistory(editing.file);
    if (versions === null) {
      setHistory([]);
      setHistoryFailed(true);
    } else {
      setHistory(versions);
      setHistoryFailed(false);
    }
    setStatus(
      `Restored ${editing.file}. It previews for 10 seconds — keep it to make it yours.`,
    );
    setRestoringId(null);
  }

  async function onRemove(file: string) {
    if (confirmFile !== file) {
      setConfirmFile(file);
      setStatus(null);
      return;
    }
    setConfirmFile(null);
    setStatus(null);
    await removeThemeFile(file);
  }

  const activeFile = keptFile;
  const isDefaultActive = activeFile === null;

  return (
    <div
      className="customizations-page studio-sheet"
      data-testid="customizations-page"
    >
      <header className="customizations-page__header studio-sheet__head">
        <div>
          <WingEyebrow page="Customizations" />
          <h1 className="stub-page__title studio-sheet__title">Customizations</h1>
          <p className="studio-sheet__lead">
            Shape how your studio looks, moves, and arranges itself — or
            co-design deeper changes with your companion.
          </p>
        </div>
        <div className="customizations-page__header-actions studio-sheet__actions">
          <Button
            variant="outline"
            data-testid="customizations-import"
            disabled={importing}
            onClick={() => void onImport()}
          >
            <Upload size={13} aria-hidden />
            {importing ? "Importing…" : "Import"}
          </Button>
          <Button
            variant="outline"
            data-testid="customizations-open-folder"
            onClick={() => void openThemesFolder()}
          >
            <FolderOpen size={13} aria-hidden />
            Folder
          </Button>
          <Button
            variant="primary"
            data-testid="customizations-create"
            disabled={creating || busy}
            onClick={() => {
              setCreating(true);
              setError(null);
              setStatus(null);
            }}
          >
            <Plus size={14} aria-hidden />
            New theme
          </Button>
        </div>
      </header>

      <p
        className="customizations-page__summary muted"
        data-testid="customizations-count"
      >
        {themeFiles.length} saved theme{themeFiles.length === 1 ? "" : "s"} ·{" "}
        wearing{" "}
        <strong>
          {activeThemeLabel}
          {isModified ? " (Modified)" : ""}
        </strong>
        {activeEntry ? (
          <>
            {" "}
            (<code>{activeEntry.file}</code>)
          </>
        ) : (
          <> · {skin.label} palette</>
        )}
        {isModified && modificationSummary.length > 0 ? (
          <> · changed: {modificationSummary.join(", ")}</>
        ) : null}
        {themePreview ? (
          <>
            {" "}
            · previewing <code>{themePreview.file}</code>
          </>
        ) : null}
      </p>

      {themeError ? (
        <p className="form-error" role="alert" data-testid="customizations-error">
          {themeError}
        </p>
      ) : null}
      {error ? (
        <p
          className="form-error"
          role="alert"
          data-testid="customizations-page-error"
        >
          {error}
        </p>
      ) : null}
      {status ? (
        <p className="form-message" role="status" data-testid="customizations-status">
          {status}
        </p>
      ) : null}

      {isModified ? (
        <div
          className="customizations-modified-bar"
          data-testid="customizations-modified-bar"
        >
          <div className="customizations-modified-bar__info">
            <span
              className="customization-card__pill customization-card__pill--modified"
              data-testid="customizations-modified-badge"
            >
              {activeThemeLabel} · Modified
            </span>
            <span className="customizations-modified-bar__detail">
              Changed: {modificationSummary.join(", ")}
            </span>
          </div>
          <div className="customizations-modified-bar__actions">
            <Button
              variant="ghost"
              data-testid="customizations-reset-overrides"
              onClick={resetAllOverrides}
            >
              <RotateCcw size={13} aria-hidden />
              Reset
            </Button>
            <Button
              variant="primary"
              data-testid="customizations-save-as-theme"
              disabled={savingModified || busy}
              onClick={() => {
                setSavingModified(true);
                setSaveThemeLabel(`${activeThemeLabel} Custom`);
                setError(null);
                setStatus(null);
              }}
            >
              <BookmarkPlus size={13} aria-hidden />
              Save as theme…
            </Button>
          </div>
        </div>
      ) : null}

      {savingModified ? (
        <section
          className="customizations-page__create"
          aria-label="Save modified look as theme"
          data-testid="customizations-save-panel"
        >
          <label className="customizations-page__field">
            <span>Save current look as a reusable theme</span>
            <input
              type="text"
              value={saveThemeLabel}
              data-testid="customizations-save-label"
              placeholder="e.g. Focus Studio"
              maxLength={48}
              onChange={(event) => setSaveThemeLabel(event.target.value)}
            />
          </label>
          <div className="customizations-page__create-actions">
            <Button
              variant="primary"
              data-testid="customizations-save-submit"
              disabled={busy}
              onClick={() => void onSaveModifiedTheme()}
            >
              {busy ? "Saving…" : "Save and activate"}
            </Button>
            <Button
              variant="ghost"
              onClick={() => {
                setSavingModified(false);
                setError(null);
              }}
            >
              <X size={13} aria-hidden />
              Cancel
            </Button>
          </div>
        </section>
      ) : null}

      {creating ? (
        <section
          className="customizations-page__create"
          aria-label="New theme"
          data-testid="customization-create-panel"
        >
          <label className="customizations-page__field">
            <span>Name</span>
            <input
              type="text"
              value={draftLabel}
              data-testid="customization-create-label"
              placeholder="e.g. Night Runway"
              maxLength={48}
              onChange={(event) => setDraftLabel(event.target.value)}
            />
          </label>
          <fieldset className="customizations-page__source">
            <legend>Start from</legend>
            <label>
              <input
                type="radio"
                name="customization-source"
                value="blank"
                checked={draftSource === "blank"}
                data-testid="customization-create-blank"
                onChange={() => setDraftSource("blank")}
              />
              Blank — name, material baseline, nothing else
            </label>
            <label>
              <input
                type="radio"
                name="customization-source"
                value="current"
                checked={draftSource === "current"}
                data-testid="customization-create-copy"
                onChange={() => setDraftSource("current")}
              />
              Copy the active theme{keptFile ? ` (${keptFile})` : ""}
            </label>
          </fieldset>
          <div className="customizations-page__create-actions">
            <Button
              variant="primary"
              data-testid="customization-create-submit"
              disabled={busy}
              onClick={() => void onCreate()}
            >
              {busy ? "Creating…" : "Create theme"}
            </Button>
            <Button
              variant="ghost"
              data-testid="customization-create-cancel"
              onClick={() => {
                setCreating(false);
                setError(null);
              }}
            >
              <X size={13} aria-hidden />
              Cancel
            </Button>
          </div>
        </section>
      ) : null}

      {editing ? (
        <section
          className="customizations-page__editor"
          aria-label={`Editing ${editing.file}`}
          data-testid="customization-editor"
        >
          <div className="customizations-page__editor-header">
            <div>
              <h2 className="customizations-page__editor-title">
                <Pencil size={14} aria-hidden />
                Editing <code>{editing.file}</code>
              </h2>
              <p className="muted">
                Fields is the visual editor; JSON is the raw file. Saved files
                are re-validated in the main process, the refusal names the
                field, and a save previews for 10 seconds before you keep it.
              </p>
            </div>
            <Button
              variant="ghost"
              data-testid="customization-editor-cancel"
              onClick={closeEditor}
            >
              <X size={13} aria-hidden />
              Close
            </Button>
          </div>

          <div
            className="customizations-page__tabs"
            role="tablist"
            aria-label="Editor view"
          >
            <button
              ref={fieldsTabRef}
              type="button"
              role="tab"
              aria-selected={editing.tab === "fields"}
              tabIndex={editing.tab === "fields" ? 0 : -1}
              className={`customizations-page__tab${editing.tab === "fields" ? " is-active" : ""}`}
              data-testid="customization-editor-tab-fields"
              onClick={() => {
                if (!switchTab("fields")) focusTab("json");
              }}
              onKeyDown={onTabKeyDown}
            >
              Fields
            </button>
            <button
              ref={jsonTabRef}
              type="button"
              role="tab"
              aria-selected={editing.tab === "json"}
              tabIndex={editing.tab === "json" ? 0 : -1}
              className={`customizations-page__tab${editing.tab === "json" ? " is-active" : ""}`}
              data-testid="customization-editor-tab-json"
              onClick={() => switchTab("json")}
              onKeyDown={onTabKeyDown}
            >
              JSON
            </button>
          </div>

          {draftLost ? (
            <p
              className="form-error"
              role="alert"
              data-testid="studio-draft-discarded"
            >
              The file changed on disk — your draft was discarded. The landed
              bytes are in the JSON tab; switch back to Fields to edit them.
            </p>
          ) : null}

          {editing.tab === "fields" ? (
            <div role="tabpanel" aria-label="Fields editor">
              {draft ? (
                <StudioFields
                  draft={draft}
                  onChange={onDraftChange}
                  onSave={() => void onStudioSave()}
                  onCancel={closeEditor}
                  saving={editing.saving}
                  refusal={saveRefused ? themeError : null}
                />
              ) : (
                <p className="customizations-page__empty">
                  This file does not parse, so there is no fields view to draw.
                  Fix it in the JSON tab and switch back to Fields once it is
                  valid.
                </p>
              )}
            </div>
          ) : (
            <div role="tabpanel" aria-label="JSON editor">
              <textarea
                className="customizations-page__editor-raw"
                spellCheck={false}
                value={editing.raw}
                data-testid="customization-editor-raw"
                aria-label={`Raw JSON of ${editing.file}`}
                onChange={(event) =>
                  setEditing({ ...editing, raw: event.target.value })
                }
              />
              <p
                className={
                  validation?.ok ? "customizations-page__valid" : "form-error"
                }
                role={validation?.ok ? "status" : "alert"}
                data-testid="customization-editor-status"
              >
                {validation === null
                  ? ""
                  : validation.ok
                    ? `Valid customization — ${validation.label}${validation.widgets === null ? "" : `, ${validation.widgets} widgets`}.`
                    : validation.error}
              </p>
              <div className="customizations-page__editor-actions">
                <Button
                  variant="primary"
                  data-testid="customization-editor-save"
                  disabled={!validation?.ok || editing.saving}
                  onClick={() => void onSave()}
                >
                  {editing.saving ? "Saving…" : "Save"}
                </Button>
              </div>
            </div>
          )}

          <section
            className="customizations-page__history"
            aria-label={`History of ${editing.file}`}
            data-testid="customization-history"
          >
            <h3 className="customizations-page__history-title">History</h3>
            <p className="customizations-page__history-note muted">
              Every save keeps the bytes it replaces, outside the theme list. A
              restore writes the snapshot back through the same gate, so it
              previews and is itself undoable.
            </p>
            {history === null ? (
              <p className="customizations-page__history-empty">Loading…</p>
            ) : historyFailed ? (
              <p className="customizations-page__history-empty">
                History could not be read — the error is above.
              </p>
            ) : history.length === 0 ? (
              <p
                className="customizations-page__history-empty"
                data-testid="customization-history-empty"
              >
                No saved versions yet — the first save starts history.
              </p>
            ) : (
              <ul className="customizations-page__history-list">
                {history.map((version) => (
                  <li
                    key={version.id}
                    className="customizations-page__history-row"
                    data-testid="customization-history-row"
                    data-version-id={version.id}
                    data-label={version.label}
                  >
                    <span className="customizations-page__history-time">
                      {relativeTime(version.savedAt)}
                    </span>
                    <span className="customizations-page__history-label">
                      {version.label}
                    </span>
                    <span className="customizations-page__history-bytes">
                      {version.bytes} B
                    </span>
                    <Button
                      variant="ghost"
                      data-testid="customization-history-restore"
                      aria-label={`Restore version ${version.label}, saved ${relativeTime(version.savedAt)}`}
                      disabled={restoringId !== null}
                      onClick={() => void onRestore(version.id)}
                    >
                      {restoringId === version.id ? "Restoring…" : "Restore"}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </section>
      ) : null}

      {/* Hero Studio Theme Card (Design C strip + live Palette & Feel bar) */}
      <section
        className="studio-panel customizations-hero"
        aria-labelledby="customizations-themes-heading"
        data-testid="customizations-themes"
      >
        <div className="customizations-hero__head">
          <div>
            <h2 id="customizations-themes-heading">Studio theme</h2>
            <p className="customizations-page__section-intro">
              Each theme bundles layout, components, feel, and palette. Pick one
              to rearrange the studio live.
            </p>
          </div>
          <div data-testid="customizations-mode-control">
            <SegmentedControl
              value={preference}
              options={THEME_OPTIONS}
              size="sm"
              ariaLabel="Appearance mode"
              onChange={setPreference}
            />
          </div>
        </div>

        <div className="customizations-theme-grid">
          {/* Built-in Default studio card */}
          <div
            className={`theme-tile${isDefaultActive ? " theme-tile--active" : ""}`}
            data-testid="customization-default-card"
            data-active={isDefaultActive ? "true" : "false"}
          >
            <button
              type="button"
              className="theme-tile__select"
              onClick={() => void clearKeptTheme()}
            >
              <ThemeWireframe
                theme={null}
                mode={resolved}
                activeSkinName={skinName}
              />
              <div className="theme-tile__title-row">
                <span className="theme-tile__name">Default</span>
                {isDefaultActive ? (
                  <span
                    className="customization-card__pill customization-card__pill--active"
                    data-testid="customization-default-active"
                  >
                    {isModified ? "Modified" : "Active"}
                  </span>
                ) : null}
              </div>
              <p className="theme-tile__desc">
                Grounded paper studio. Inherits your active palette ({skin.label}
                ).
              </p>
            </button>
            <div className="theme-tile__foot">
              <span className="theme-tile__meta">Built-in</span>
            </div>
          </div>

          {/* Profile theme files (bundled presets + saved themes) */}
          <ul className="customizations-page__list customizations-theme-grid__files">
            {themeFiles.map(({ file, theme }) => {
              const isActive = activeFile === file;
              const confirming = confirmFile === file;
              const previewing = themePreview?.file === file;
              const gallery = GALLERY_FILES.has(file);
              return (
                <li
                  key={file}
                  className={`theme-tile customization-card${isActive ? " theme-tile--active customization-card--active" : ""}`}
                  data-testid={`customization-${file.replace(/\.json$/i, "")}`}
                  data-active={isActive ? "true" : "false"}
                >
                  <div className="theme-tile__body">
                    <button
                      type="button"
                      className="theme-tile__select"
                      onClick={() =>
                        isActive ? void clearKeptTheme() : keepThemeFile(file)
                      }
                    >
                      <ThemeWireframe
                        theme={theme}
                        mode={resolved}
                        activeSkinName={skinName}
                      />
                      <div className="theme-tile__title-row">
                        <span className="theme-tile__name">{theme.label}</span>
                        {previewing ? (
                          <span
                            className="customization-card__pill"
                            data-testid="customization-previewing"
                          >
                            Previewing
                          </span>
                        ) : null}
                        {isActive ? (
                          <span
                            className="customization-card__pill customization-card__pill--active"
                            data-testid="customization-active"
                          >
                            {isModified ? "Modified" : "Active"}
                          </span>
                        ) : null}
                        {gallery ? (
                          <span
                            className="customization-card__pill customization-card__pill--gallery"
                            data-testid="customization-gallery-chip"
                          >
                            Preset
                          </span>
                        ) : null}
                      </div>
                      {theme.description ? (
                        <p className="theme-tile__desc">{theme.description}</p>
                      ) : null}
                    </button>
                    {gallery ? (
                      <p
                        className="customization-card__gallery-note"
                        data-testid="customization-gallery-note"
                      >
                        Bundled example — remove it and it stays gone.
                      </p>
                    ) : null}
                  </div>
                  <div className="theme-tile__foot">
                    <label className="customization-switch">
                      <span className="customization-switch__label">Active</span>
                      <button
                        type="button"
                        role="switch"
                        className="customization-switch__control"
                        aria-checked={isActive}
                        aria-label={`${isActive ? "Deactivate" : "Activate"} ${theme.label}`}
                        data-testid="customization-toggle"
                        onClick={() =>
                          isActive ? void clearKeptTheme() : keepThemeFile(file)
                        }
                      >
                        <span className="customization-switch__knob" aria-hidden />
                      </button>
                    </label>
                    <div className="theme-tile__actions">
                      <Button
                        variant="ghost"
                        data-testid="customization-edit"
                        aria-label={`Edit ${theme.label}`}
                        onClick={() => void onEdit(file)}
                      >
                        <Pencil size={12} aria-hidden />
                        Edit
                      </Button>
                      <Button
                        variant="ghost"
                        destructive={confirming}
                        data-testid="customization-remove"
                        aria-label={
                          confirming
                            ? `Remove? ${file} — press again to confirm`
                            : `Remove ${file}`
                        }
                        onClick={() => void onRemove(file)}
                      >
                        {confirming ? "Remove?" : "Remove"}
                      </Button>
                      {confirming ? (
                        <Button
                          variant="ghost"
                          data-testid="customization-remove-cancel"
                          aria-label={`Cancel removing ${file}`}
                          onClick={() => setConfirmFile(null)}
                        >
                          Cancel
                        </Button>
                      ) : null}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>

        {/* Inline Palette + Feel Bar */}
        <div className="customizations-hero__bar">
          <div className="customizations-palette-strip">
            <span className="customizations-hero__bar-label">Palette</span>
            <div
              className="customizations-palette-chips"
              role="group"
              aria-label="Palettes"
            >
              {visiblePalettes.map((palette) => {
                const paletteColors = resolveSkinPalette(palette, resolved);
                const selected =
                  activePaletteSlug === palette.name &&
                  (!activeEntry?.theme.colors || paletteOverride === palette.name);
                return (
                  <button
                    key={palette.name}
                    type="button"
                    className={`palette-chip${selected ? " is-active" : ""}`}
                    aria-pressed={selected}
                    data-testid={`customizations-palette-${palette.name}`}
                    onClick={() => setSkin(palette.name)}
                  >
                    <span
                      className="palette-chip__dot"
                      aria-hidden
                      style={{ background: paletteColors.primary }}
                    />
                    {palette.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="customizations-feel-strip">
            <span className="customizations-hero__bar-label">Feel</span>
            <div
              className="ui-segmented ui-segmented--sm"
              role="radiogroup"
              aria-label="Studio density feel"
            >
              {FEEL_OPTIONS.map((option) => {
                const active = material.density === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    className={`ui-segmented__option${active ? " is-active" : ""}`}
                    data-testid={`customizations-feel-${option.value}`}
                    onClick={() =>
                      setMaterialOverride({
                        density: option.value,
                        typeScale: option.value,
                      })
                    }
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* Components (side-by-side Area Lens + Agent Picker; hidden during studio draft) */}
      {draft ? null : (
        <>
          <section
            className="studio-panel"
            aria-labelledby="customizations-components-heading"
            data-testid="customizations-components"
          >
            <div className="studio-panel__head">
              <h2 id="customizations-components-heading">Components</h2>
              <span className="studio-panel__count">4</span>
            </div>
            <p className="customizations-page__components-intro">
              Change how the wing switcher, area lens, agent picker and review
              layout appear. Picks apply at once and mark your active theme as
              modified until saved or reset.
            </p>
            <div className="customizations-components-grid">
              <WingSwitcherCard />
              <DomainPickerCard />
              <AgentPickerCard />
              <ReviewLayoutCard />
            </div>
          </section>

          {/* Vault-installed themes & sandboxed dashboard cards catalog */}
          <ExtensionsCatalogSection />

          {/* Design A expandable parts */}
          <CustomizePartsAccordion />

          {/* Phase 2: Per-area theme assignments */}
          <AreaThemesCard />

          {/* Design C agent-first deep customization */}
          <CompanionStylingCard />
        </>
      )}
    </div>
  );
}
