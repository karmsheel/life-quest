import "@/styles/define.css";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useSearchParams } from "react-router-dom";
import {
  GitBranch,
  LayoutGrid,
  Lock,
  PanelRightClose,
  PanelRightOpen,
} from "lucide-react";
import {
  DOCUMENT_KIND_LABELS,
  assertEditable,
  liveAreas,
  type DocumentKind,
  type DoctrineDocument,
  type DoctrineRevision,
  type DoctrineSourceRef,
  type Result,
} from "@lifequest/vault-core/pure";
import { DOCUMENT_KIND_COACHING } from "@/lib/doctrine-copy";
import { api } from "@/lib/ipc";
import { useDomainLens } from "@/components/shell/useActiveDomain";
import { WingEyebrow } from "@/components/shell/WingEyebrow";
import { Button } from "@/components/ui/Button";
import { PageMenu } from "@/components/ui/PageMenu";
import { DocumentLockBadge } from "@/components/documents/DocumentLockBadge";
import { LiveMarkdownEditor } from "@/components/documents/LiveMarkdownEditor";
import { MarkdownView } from "@/components/documents/MarkdownView";
import { ProposeChangeDialog } from "@/components/documents/ProposeChangeDialog";
import { useVault } from "@/state/VaultProvider";
import { DEFINE_PAGE_META, formatShortDate } from "./define-meta";
import { DoctrineBlameView } from "./DoctrineBlameView";
import { DoctrineLedger } from "./DoctrineLedger";
import { DoctrineProseDiff } from "./DoctrineProseDiff";
import { DoctrineSourcePicker } from "./DoctrineSourcePicker";

async function saveImageFile(
  slug: string,
  file: File,
): Promise<Result<{ relPath: string }>> {
  const buf = new Uint8Array(await file.arrayBuffer());
  return api().documentMediaSave(slug, { bytes: buf, mime: file.type });
}

export type DefineDoctrineWorkspaceProps = {
  kind: DocumentKind;
  /** Controlled area slug when embedded inside Vision's unified outline. */
  selectedSlug?: string | null;
  onSelectSlug?: (slug: string) => void;
  /** Hide the horizontal Area Ribbon when an outer sidebar already picks areas. */
  hideAreaRibbon?: boolean;
  /** Optional compact strip rendered under the manuscript paper (e.g. Vision Board preview). */
  bottomSlot?: ReactNode;
};

/**
 * Flagship Define wing surface (Hybrid Option A + B + C):
 * - Immediate open-on-arrival Living Manuscript (`LiveMarkdownEditor` square paper)
 * - Persistent vertical Evolution Ledger with Journal/Review provenance & quotes
 * - Toggleable paragraph-level Git-Blame Margin with non-occluding inline Origin Cards
 * - Inline tracked-changes Prose Diff when inspecting any historical commit
 * - Optional Compare All Areas (Atlas Matrix) toggle
 */
export function DefineDoctrineWorkspace({
  kind,
  selectedSlug: controlledSlug,
  onSelectSlug,
  hideAreaRibbon = false,
  bottomSlot,
}: DefineDoctrineWorkspaceProps) {
  const { snapshot, refresh, reloadGeneration } = useVault();
  const lens = useDomainLens();
  const [searchParams, setSearchParams] = useSearchParams();

  const meta = DEFINE_PAGE_META[kind];

  const domains = useMemo(() => {
    const allLive = liveAreas(snapshot?.domains ?? []);
    if (lens.kind === "domain") {
      return allLive.filter((d) => d.slug === lens.slug);
    }
    return allLive;
  }, [snapshot?.domains, lens]);

  const queryArea = searchParams.get("area");
  const [internalSlug, setInternalSlug] = useState<string | null>(null);

  const activeSlug = useMemo(() => {
    if (controlledSlug && domains.some((d) => d.slug === controlledSlug)) {
      return controlledSlug;
    }
    if (queryArea && domains.some((d) => d.slug === queryArea)) {
      return queryArea;
    }
    if (internalSlug && domains.some((d) => d.slug === internalSlug)) {
      return internalSlug;
    }
    return domains[0]?.slug ?? null;
  }, [controlledSlug, domains, internalSlug, queryArea]);

  const activeDomain = useMemo(
    () => domains.find((d) => d.slug === activeSlug) ?? null,
    [domains, activeSlug],
  );

  const [document, setDocument] = useState<DoctrineDocument | null>(null);
  const [titleDraft, setTitleDraft] = useState("");
  const [draft, setDraft] = useState("");
  const [revisions, setRevisions] = useState<DoctrineRevision[]>([]);
  const [revisionCounts, setRevisionCounts] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [lockPending, setLockPending] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [changeNote, setChangeNote] = useState("");
  const [sourceRef, setSourceRef] = useState<DoctrineSourceRef | null>(null);
  const [proposeOpen, setProposeOpen] = useState(false);

  const [compareAll, setCompareAll] = useState(false);
  const [blameOn, setBlameOn] = useState(false);
  const [ledgerOpen, setLedgerOpen] = useState(true);
  const [selectedRevisionId, setSelectedRevisionId] = useState<string | null>(null);

  const loadGenRef = useRef(0);
  const appliedGenRef = useRef(reloadGeneration);
  const latestDraftRef = useRef(draft);
  latestDraftRef.current = draft;

  const fetchHistory = useCallback(
    async (slug: string, docKind: DocumentKind): Promise<DoctrineRevision[]> => {
      try {
        const fn = api().documentHistory;
        if (typeof fn !== "function") return [];
        const res = (await fn(slug, docKind)) as Result<DoctrineRevision[]> | null;
        if (!res || !res.ok || !Array.isArray(res.value)) return [];
        return res.value;
      } catch {
        return [];
      }
    },
    [],
  );

  // Quietly gather revision counts for the Area Ribbon badges.
  useEffect(() => {
    let cancelled = false;
    if (domains.length === 0) return;
    void (async () => {
      const pairs = await Promise.all(
        domains.map(async (d) => {
          const hist = await fetchHistory(d.slug, kind);
          return [d.slug, hist.length] as const;
        }),
      );
      if (cancelled) return;
      const next: Record<string, number> = {};
      for (const [slug, count] of pairs) next[slug] = count;
      setRevisionCounts(next);
    })();
    return () => {
      cancelled = true;
    };
  }, [domains, fetchHistory, kind, reloadGeneration]);

  const loadActive = useCallback(
    async (opts?: { quiet?: boolean }) => {
      if (!activeSlug) {
        setDocument(null);
        setTitleDraft("");
        setDraft("");
        setRevisions([]);
        setLoading(false);
        return;
      }
      const gen = ++loadGenRef.current;
      const targetSlug = activeSlug;
      if (!opts?.quiet) setLoading(true);
      setLoadError(null);
      setActionError(null);
      setActionMessage(null);
      setSelectedRevisionId(null);

      try {
        const [docRes, hist] = await Promise.all([
          api().documentGet(targetSlug, kind),
          fetchHistory(targetSlug, kind),
        ]);
        if (gen !== loadGenRef.current) return;
        setRevisions(hist);
        setRevisionCounts((prev) => ({ ...prev, [targetSlug]: hist.length }));
        if (!docRes.ok) {
          setDocument(null);
          setLoadError(docRes.error);
          return;
        }
        setDocument(docRes.value);
        setTitleDraft(docRes.value.title);
        setDraft(docRes.value.bodyMarkdown);
      } catch (err) {
        if (gen !== loadGenRef.current) return;
        setDocument(null);
        setLoadError(err instanceof Error ? err.message : "Failed to load document");
      } finally {
        if (gen === loadGenRef.current) setLoading(false);
      }
    },
    [activeSlug, fetchHistory, kind],
  );

  useEffect(() => {
    void loadActive();
  }, [loadActive]);

  const locked = document ? document.locked : false;
  const editable = document ? assertEditable(locked) : { ok: true as const };
  const isDirty = useMemo(() => {
    if (!document) return false;
    return titleDraft !== document.title || draft !== document.bodyMarkdown;
  }, [document, draft, titleDraft]);

  useEffect(() => {
    if (appliedGenRef.current === reloadGeneration) return;
    appliedGenRef.current = reloadGeneration;
    if (isDirty) {
      setActionMessage(
        "This document changed elsewhere. Your unsaved edits are kept; save to replace, or switch areas and return to reload.",
      );
      return;
    }
    void loadActive({ quiet: true });
  }, [reloadGeneration, isDirty, loadActive]);

  function selectArea(slug: string) {
    setCompareAll(false);
    setSelectedRevisionId(null);
    setChangeNote("");
    setSourceRef(null);
    if (onSelectSlug) {
      onSelectSlug(slug);
    } else {
      setInternalSlug(slug);
      const nextParams = new URLSearchParams(searchParams);
      nextParams.set("area", slug);
      setSearchParams(nextParams, { replace: true });
    }
  }

  async function onSave() {
    if (!activeSlug || !document || locked) return;
    setSaving(true);
    setActionError(null);
    setActionMessage(null);
    try {
      const sentBody = draft;
      const titleChanged =
        titleDraft.trim().length > 0 && titleDraft.trim() !== document.title;
      const res = await api().documentSave(
        activeSlug,
        kind,
        sentBody,
        titleChanged ? titleDraft.trim() : undefined,
        changeNote.trim() || undefined,
        sourceRef,
      );
      if (!res.ok) {
        setActionError(res.error);
        return;
      }
      if (latestDraftRef.current === sentBody) {
        setDocument(res.value);
        setTitleDraft(res.value.title);
        setDraft(res.value.bodyMarkdown);
      } else {
        setDocument(res.value);
      }
      setChangeNote("");
      setSourceRef(null);
      const hist = await fetchHistory(activeSlug, kind);
      setRevisions(hist);
      setRevisionCounts((prev) => ({ ...prev, [activeSlug]: hist.length }));
      setActionMessage("Saved");
      await refresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Failed to save document");
    } finally {
      setSaving(false);
    }
  }

  async function onLock(nextLocked: boolean) {
    if (!activeSlug || !document || lockPending) return;
    setLockPending(true);
    setActionError(null);
    setActionMessage(null);
    try {
      const res = await api().documentSetLocked(activeSlug, kind, nextLocked);
      if (!res.ok) {
        setActionError(res.error);
        return;
      }
      await refresh();
      await loadActive({ quiet: true });
      setActionMessage(nextLocked ? "Locked" : "Unlocked");
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Failed to update lock");
    } finally {
      setLockPending(false);
    }
  }

  async function insertSavedImage(file: File): Promise<string | null> {
    if (!activeSlug) return null;
    const res = await saveImageFile(activeSlug, file);
    if (!res.ok) {
      setActionError(res.error);
      return null;
    }
    setActionError(null);
    return `\n![](${res.value.relPath})\n`;
  }

  if (domains.length === 0) {
    return (
      <div className="define-workspace studio-sheet">
        <header className="define-header studio-sheet__head">
          <div>
            <WingEyebrow page={meta.label} />
            <h1 className="studio-sheet__title">{meta.label}</h1>
            <p className="studio-sheet__lead">{meta.lead}</p>
          </div>
        </header>
        <p className="muted">No live areas yet.</p>
      </div>
    );
  }

  const busy = saving || lockPending;
  const currentRevNum = revisions.length;
  const lastUpdatedText = document?.updatedAt ? formatShortDate(document.updatedAt) : null;

  return (
    <div
      className={`define-workspace studio-sheet${hideAreaRibbon ? " define-workspace--embedded" : ""}`}
      data-testid="define-workspace"
      data-kind={kind}
    >
      <header className="define-header studio-sheet__head">
        <div className="define-header__left">
          <WingEyebrow page={meta.label} />
          <div className="define-header__title-row">
            <h1 className="studio-sheet__title">
              {hideAreaRibbon && activeDomain
                ? `${activeDomain.meta.name} ${meta.label}`
                : meta.label}
            </h1>
            {document && !compareAll ? (
              <DocumentLockBadge locked={locked} />
            ) : null}
          </div>
          <p className="studio-sheet__lead">{meta.lead}</p>
        </div>

        <div className="define-header__actions">
          {domains.length > 1 && !hideAreaRibbon ? (
            <Button
              variant={compareAll ? "primary" : "outline"}
              data-testid="define-compare-toggle"
              aria-pressed={compareAll}
              onClick={() => setCompareAll((prev) => !prev)}
            >
              <LayoutGrid size={14} aria-hidden />
              <span>{compareAll ? "Focused editor" : "Compare all areas"}</span>
            </Button>
          ) : null}

          {!compareAll ? (
            <>
              <Button
                variant={blameOn ? "primary" : "outline"}
                data-testid="define-blame-toggle"
                aria-pressed={blameOn}
                onClick={() => {
                  setSelectedRevisionId(null);
                  setBlameOn((prev) => !prev);
                }}
              >
                <GitBranch size={14} aria-hidden />
                <span>{blameOn ? "Blame margin: ON" : "Blame margin"}</span>
              </Button>

              <Button
                variant="ghost"
                data-testid="define-ledger-toggle"
                aria-pressed={ledgerOpen}
                title={ledgerOpen ? "Hide Evolution Ledger" : "Show Evolution Ledger"}
                onClick={() => setLedgerOpen((prev) => !prev)}
              >
                {ledgerOpen ? (
                  <PanelRightClose size={15} aria-hidden />
                ) : (
                  <PanelRightOpen size={15} aria-hidden />
                )}
              </Button>

              {document ? (
                <PageMenu
                  label="Document actions"
                  testId="document-page-menu"
                  lock={{
                    testId: "document-lock-toggle",
                    locked,
                    busy: lockPending,
                    label: locked ? "Unlock this document" : "Lock this document",
                    onToggle: () => void onLock(!locked),
                  }}
                  actions={
                    locked
                      ? [
                          {
                            testId: "document-propose",
                            label: "Propose revision",
                            disabled: busy,
                            onSelect: () => setProposeOpen(true),
                          },
                        ]
                      : []
                  }
                />
              ) : null}
            </>
          ) : null}
        </div>
      </header>

      {/* Flush Area Ribbon (Option A) */}
      {!hideAreaRibbon && !compareAll ? (
        <div
          className="define-area-ribbon"
          role="tablist"
          aria-label={`${meta.label} areas`}
          data-testid="define-area-ribbon"
        >
          <div className="define-area-ribbon__tabs">
            {domains.map((domain) => {
              const doc = domain.documents[kind];
              const isSelected = domain.slug === activeSlug;
              const revCount = revisionCounts[domain.slug] ?? 0;
              return (
                <button
                  key={domain.slug}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  data-testid={`define-area-tab-${domain.slug}`}
                  className={`define-area-tab${isSelected ? " is-active" : ""}`}
                  onClick={() => selectArea(domain.slug)}
                >
                  <span
                    className={`define-dot ${
                      doc?.locked ? "define-dot--locked" : "define-dot--draft"
                    }`}
                    aria-hidden
                  />
                  <span>{domain.meta.name}</span>
                  {revCount > 0 ? (
                    <span className="define-area-tab__rev">v{revCount}</span>
                  ) : null}
                </button>
              );
            })}
          </div>
          {lastUpdatedText ? (
            <span className="define-area-ribbon__meta">
              {currentRevNum > 0 ? `v${currentRevNum} · ` : ""}
              Updated {lastUpdatedText}
            </span>
          ) : null}
        </div>
      ) : null}

      {/* Mode 1: Compare All Areas (Atlas Matrix from Option B) */}
      {compareAll ? (
        <section className="define-atlas" data-testid="define-atlas-matrix">
          {domains.map((domain) => {
            const doc = domain.documents[kind];
            const body = doc?.bodyMarkdown ?? "";
            const empty = body.trim().length === 0;
            const revCount = revisionCounts[domain.slug] ?? 0;
            return (
              <button
                key={domain.slug}
                type="button"
                className="define-atlas__card"
                data-testid={`define-atlas-card-${domain.slug}`}
                onClick={() => selectArea(domain.slug)}
              >
                <div className="define-atlas__card-head">
                  <div className="define-atlas__card-title">
                    <span>{domain.meta.name}</span>
                    {revCount > 0 ? (
                      <span className="define-pill define-pill--neutral">v{revCount}</span>
                    ) : null}
                  </div>
                  <DocumentLockBadge locked={doc?.locked ?? false} />
                </div>
                <div className="define-atlas__card-body">
                  {empty ? (
                    <p className="muted">{DOCUMENT_KIND_COACHING[kind]}</p>
                  ) : (
                    <MarkdownView markdown={body} slug={domain.slug} />
                  )}
                </div>
                <div className="define-atlas__card-foot">
                  <span>Open manuscript &amp; evolution →</span>
                </div>
              </button>
            );
          })}
        </section>
      ) : (
        /* Mode 2: Living Manuscript + Persistent Evolution Ledger */
        <div
          className={`define-split${ledgerOpen ? "" : " define-split--solo"}`}
        >
          <section className="define-manuscript-col">
            {loading ? (
              <p className="muted define-status">Loading document…</p>
            ) : loadError || !document ? (
              <div className="define-error-box">
                <p className="form-error" role="alert">
                  {loadError ?? "Document not found"}
                </p>
                <Button variant="outline" onClick={() => void loadActive()}>
                  Retry
                </Button>
              </div>
            ) : selectedRevisionId ? (
              <DoctrineProseDiff
                revisions={revisions}
                revisionId={selectedRevisionId}
                onSelectRevision={setSelectedRevisionId}
              />
            ) : (
              <>
                <article
                  className="define-paper"
                  data-testid="define-manuscript-paper"
                >
                  <div className="define-paper__head">
                    {locked || blameOn ? (
                      <div className="define-paper__title">{document.title}</div>
                    ) : (
                      <input
                        type="text"
                        className="define-paper__title-input"
                        data-testid="define-title-input"
                        aria-label="Document title"
                        value={titleDraft}
                        onChange={(e) => setTitleDraft(e.target.value)}
                        disabled={busy}
                      />
                    )}
                    <div className="define-paper__meta">
                      {currentRevNum > 0 ? `v${currentRevNum}` : "Draft"}
                      {lastUpdatedText ? ` · ${lastUpdatedText}` : ""}
                    </div>
                  </div>

                  {!blameOn && draft.trim().length === 0 ? (
                    <p className="define-coaching muted">
                      {DOCUMENT_KIND_COACHING[kind]}
                    </p>
                  ) : null}

                  {blameOn ? (
                    <DoctrineBlameView
                      bodyMarkdown={draft}
                      revisions={revisions}
                      slug={activeSlug!}
                      onInspectRevision={(revId) => setSelectedRevisionId(revId)}
                    />
                  ) : (
                    <div className="define-paper__editor">
                      <LiveMarkdownEditor
                        testId="document-editor"
                        value={draft}
                        onChange={setDraft}
                        slug={activeSlug!}
                        readOnly={locked}
                        onInsertFile={insertSavedImage}
                        ariaLabel={`${DOCUMENT_KIND_LABELS[kind]}${activeDomain ? ` for ${activeDomain.meta.name}` : ""} body`}
                        placeholder="Write this document."
                      />
                    </div>
                  )}
                </article>

                {actionError ? (
                  <p className="form-error" role="alert">
                    {actionError}
                  </p>
                ) : null}
                {actionMessage ? (
                  <p className="define-feedback" role="status">
                    {actionMessage}
                  </p>
                ) : null}

                {/* Footer bar: Locked acts OR Unlocked reflection + provenance save bar */}
                {!editable.ok ? (
                  <div className="define-footer">
                    <div className="define-footer__lock-note">
                      <Lock size={13} aria-hidden />
                      <span>Locked · unlock to edit or file a Decision</span>
                    </div>
                    <div className="define-footer__acts">
                      <Button
                        variant="outline"
                        data-testid="define-propose-btn"
                        disabled={busy}
                        onClick={() => setProposeOpen(true)}
                      >
                        Propose revision
                      </Button>
                      <Button
                        variant="primary"
                        data-testid="define-unlock-btn"
                        disabled={busy}
                        onClick={() => void onLock(false)}
                      >
                        Unlock to edit
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="define-footer define-footer--edit">
                    {isDirty ? (
                      <div className="define-save-bar">
                        <input
                          type="text"
                          className="define-save-bar__note"
                          data-testid="document-change-note"
                          placeholder="Why did this evolve? (your words or journal quote)"
                          aria-label="Why did this evolve? (optional)"
                          value={changeNote}
                          onChange={(e) => setChangeNote(e.target.value)}
                          disabled={busy}
                        />
                        <DoctrineSourcePicker
                          value={sourceRef}
                          onChange={setSourceRef}
                          disabled={busy}
                        />
                      </div>
                    ) : (
                      <span className="define-footer__lock-note muted">
                        Unlocked · edits record a new revision in the Evolution Ledger
                      </span>
                    )}

                    <div className="define-footer__acts">
                      <Button
                        variant="primary"
                        data-testid="define-save-btn"
                        disabled={busy || !isDirty}
                        onClick={() => void onSave()}
                      >
                        {saving ? "Saving…" : "Save revision"}
                      </Button>
                    </div>
                  </div>
                )}

                {bottomSlot ? <div className="define-bottom-slot">{bottomSlot}</div> : null}
              </>
            )}
          </section>

          {ledgerOpen ? (
            <DoctrineLedger
              revisions={revisions}
              selectedRevisionId={selectedRevisionId}
              onSelectRevision={(id) => {
                setSelectedRevisionId(id);
                if (id) setBlameOn(false);
              }}
            />
          ) : null}
        </div>
      )}

      {document && activeSlug ? (
        <ProposeChangeDialog
          open={proposeOpen}
          target={{ type: "doctrine", domainSlug: activeSlug, kind }}
          currentTitle={document.title}
          currentBody={document.bodyMarkdown}
          onClose={() => setProposeOpen(false)}
          onSubmitted={() => {
            setActionMessage("Proposal submitted — review it under Decisions.");
            void refresh();
          }}
        />
      ) : null}
    </div>
  );
}
