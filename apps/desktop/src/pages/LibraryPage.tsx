import "@/styles/images.css";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
} from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import type {
  Asset,
  ConsolidationReport,
  DailyNoteIndexEntry,
} from "@lifequest/vault-core";
import {
  DOCTRINE_ORDER,
  DOCUMENT_KIND_LABELS,
  formatLocalIsoDayMonth,
  isAreaLive,
  periodTodayLocalIso,
  type DocumentKind,
  type LibraryDocument,
} from "@lifequest/vault-core/pure";
import { Button } from "@/components/ui/Button";
import { useConfirm } from "@/components/ui/useConfirm";
import {
  assetKindLabel,
  formatAssetBytes,
  prepareAssetFile,
} from "@/components/library/asset-files";
import { useAssetUrls } from "@/components/library/useAssetUrls";
import { WingEyebrow } from "@/components/shell/WingEyebrow";
import { api } from "@/lib/ipc";
import { weekdayOf } from "@/lib/journal-date";
import { useVault } from "@/state/VaultProvider";

/** How long an inline edit waits before it is written to the store. */
const EDIT_DELAY_MS = 700;

type KindTab =
  | "all"
  | "image"
  | "pdf"
  | "document"
  | "journal"
  | "link"
  | "other";

type DocSubtype =
  | "all"
  | "note"
  | "about-me"
  | "doctrine"
  | "project"
  | "ideal"
  | "file";

function isKindTab(value: string | null): value is KindTab {
  return (
    value === "all" ||
    value === "image" ||
    value === "pdf" ||
    value === "document" ||
    value === "journal" ||
    value === "link" ||
    value === "other"
  );
}

/**
 * The kind tab an asset belongs to.
 *
 * Uploaded document files (`.docx`, `.csv`, `.txt`, `.md`, etc.) live under
 * `document` beside vault-authored markdown documents; video, audio and
 * unclassified files land under `other` so nothing is ever hidden.
 */
function tabOfAsset(asset: Asset): Exclude<KindTab, "all" | "journal"> {
  if (asset.kind === "image") return "image";
  if (asset.kind === "pdf") return "pdf";
  if (asset.kind === "document") return "document";
  if (asset.kind === "link") return "link";
  return "other";
}

const TABS: Array<{ id: KindTab; label: string }> = [
  { id: "all", label: "All" },
  { id: "image", label: "Images" },
  { id: "pdf", label: "PDFs" },
  { id: "document", label: "Documents" },
  { id: "journal", label: "Daily Journal" },
  { id: "link", label: "Links" },
  { id: "other", label: "Other" },
];

const DOC_SUBTYPES: Array<{ id: DocSubtype; label: string }> = [
  { id: "all", label: "All documents" },
  { id: "note", label: "Notes" },
  { id: "about-me", label: "About Me" },
  { id: "doctrine", label: "Doctrine" },
  { id: "project", label: "Projects" },
  { id: "ideal", label: "Ideal State" },
  { id: "file", label: "Uploaded files" },
];

const DOC_SUBTYPE_LABELS: Record<Exclude<DocSubtype, "all" | "file">, string> = {
  note: "Note",
  "about-me": "About Me",
  doctrine: "Doctrine",
  project: "Project",
  ideal: "Ideal State",
};

type IdealSummary = {
  id: string;
  title: string;
  updatedAt?: string;
};

type ProjectSummary = {
  id: string;
  title: string;
  domainSlug: string | null;
  updatedAt?: string;
};

type UnifiedAssetItem = {
  kind: "asset";
  id: string;
  tab: Exclude<KindTab, "all" | "journal">;
  docSubtype: "file" | null;
  asset: Asset;
  areaSlugs: string[];
  tags: string[];
  searchText: string;
  sortKey: string;
};

type UnifiedDocumentItem = {
  kind: "document";
  id: string;
  tab: "document";
  docSubtype: Exclude<DocSubtype, "all" | "file">;
  title: string;
  subtitle: string;
  excerpt: string;
  areaSlugs: string[];
  tags: string[];
  locked: boolean;
  agentOwned: boolean;
  href: string;
  searchText: string;
  sortKey: string;
};

type UnifiedJournalItem = {
  kind: "journal";
  id: string;
  tab: "journal";
  docSubtype: null;
  date: string;
  title: string;
  weekday: string;
  excerpt: string;
  areaSlugs: string[];
  tags: string[];
  href: string;
  searchText: string;
  sortKey: string;
};

type UnifiedItem = UnifiedAssetItem | UnifiedDocumentItem | UnifiedJournalItem;

function rows<T>(value: unknown): T[] {
  if (Array.isArray(value)) return value as T[];
  if (
    value &&
    typeof value === "object" &&
    Array.isArray((value as { records?: unknown }).records)
  ) {
    return (value as { records: T[] }).records;
  }
  return [];
}

function firstLineExcerpt(markdown: string, maxLen = 140): string {
  const cleaned = markdown
    .split(/\r?\n/)
    .map((line) => line.replace(/^#+\s*/, "").trim())
    .find((line) => line.length > 0);
  if (!cleaned) return "";
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 1)}…` : cleaned;
}

/**
 * Home → Library: the vault's single surface for all primary source material.
 *
 * Every asset (pictures, PDFs, uploaded files, video, recordings, links),
 * every authored vault document (Notes, About Me, Doctrine, Projects, Ideal
 * State), and every Daily Journal entry lives here behind kind filters, area
 * filters, and tags. Clicking a document or journal card opens its editor;
 * uploaded assets remain inline-editable for captions, areas, and tags.
 */
export default function LibraryPage() {
  const { ask, dialog } = useConfirm();
  const { snapshot, reloadGeneration } = useVault();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const tabParam = searchParams.get("tab");
  const tab: KindTab = isKindTab(tabParam) ? tabParam : "all";
  const [assets, setAssets] = useState<Asset[] | null>(null);
  const [notes, setNotes] = useState<LibraryDocument[]>([]);
  const [ideals, setIdeals] = useState<IdealSummary[]>([]);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [journalEntries, setJournalEntries] = useState<DailyNoteIndexEntry[]>([]);
  const [consolidation, setConsolidation] = useState<ConsolidationReport | null>(null);
  const [consolidating, setConsolidating] = useState(false);
  const [consolidationDecisionId, setConsolidationDecisionId] = useState<string | null>(null);

  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [creatingNote, setCreatingNote] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [docSubtype, setDocSubtype] = useState<DocSubtype>("all");
  const [area, setArea] = useState<string>("all");
  const [tag, setTag] = useState<string>("all");
  const [query, setQuery] = useState("");
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState("");
  const [linkName, setLinkName] = useState("");

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const dragDepth = useRef(0);
  const editTimers = useRef(new Map<string, number>());

  const { urls, missing } = useAssetUrls(assets);
  const today = periodTodayLocalIso();

  const setTab = useCallback(
    (next: KindTab) => {
      if (next !== "document") setDocSubtype("all");
      setSearchParams(
        (prev) => {
          const updated = new URLSearchParams(prev);
          if (next === "all") updated.delete("tab");
          else updated.set("tab", next);
          return updated;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );

  // ── load everything the vault keeps ──────────────────────────────────────
  useEffect(() => {
    let cancelled = false;
    const bridge = api();

    const safeCall = async <T,>(
      fn: (() => Promise<T>) | undefined,
    ): Promise<T | null> => {
      if (typeof fn !== "function") return null;
      try {
        return await fn();
      } catch {
        return null;
      }
    };

    void (async () => {
      const [assetRes, noteRes, idealRes, projectRes, journalRes, previewRes] =
        await Promise.all([
          safeCall(() => bridge.assetsList()),
          safeCall(() => bridge.libraryList()),
          safeCall(() => bridge.idealStateList()),
          safeCall(() => bridge.projectsList()),
          safeCall(() => bridge.dailyNoteList()),
          safeCall(() => bridge.libraryConsolidateDryRun()),
        ]);

      if (cancelled) return;

      if (assetRes && assetRes.ok) {
        setAssets(assetRes.value);
      } else {
        setAssets([]);
        if (assetRes && !assetRes.ok) setError(assetRes.error);
      }

      if (noteRes && noteRes.ok) {
        setNotes(
          rows<LibraryDocument>(noteRes.value).filter(
            (entry) => entry && entry.deletedAt == null,
          ),
        );
      } else {
        setNotes([]);
      }

      if (idealRes && idealRes.ok) {
        setIdeals(
          rows<{ id: string; title: string | null; updatedAt?: string }>(
            idealRes.value,
          )
            .filter((row) => row && typeof row.id === "string")
            .map((row) => ({
              id: row.id,
              title: row.title?.trim() || "Untitled",
              updatedAt: row.updatedAt,
            })),
        );
      } else {
        setIdeals([]);
      }

      if (projectRes && projectRes.ok) {
        setProjects(
          rows<{
            id: string;
            title: string;
            domainSlug?: string | null;
            updatedAt?: string;
          }>(projectRes.value)
            .filter((row) => row && typeof row.id === "string")
            .map((row) => ({
              id: row.id,
              title: row.title,
              domainSlug: row.domainSlug ?? null,
              updatedAt: row.updatedAt,
            })),
        );
      } else {
        setProjects([]);
      }

      if (journalRes && journalRes.ok) {
        setJournalEntries(
          journalRes.value
            .filter((entry) => !entry.error && entry.date <= today)
            .slice()
            .reverse(),
        );
      } else {
        setJournalEntries([]);
      }

      if (previewRes && previewRes.ok) {
        setConsolidation(previewRes.value);
      } else {
        setConsolidation(null);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [reloadGeneration, today]);

  useEffect(() => {
    return () => {
      for (const timer of editTimers.current.values()) {
        window.clearTimeout(timer);
      }
      editTimers.current.clear();
    };
  }, []);

  // The live areas the operator can tag or filter by.
  const liveDomains = useMemo(
    () => (snapshot?.domains ?? []).filter((domain) => isAreaLive(domain)),
    [snapshot],
  );
  const areas = useMemo(
    () => liveDomains.map((domain) => ({ slug: domain.slug, name: domain.meta.name })),
    [liveDomains],
  );
  const areaNames = useMemo(() => {
    const map = new Map<string, string>();
    for (const entry of areas) map.set(entry.slug, entry.name);
    return map;
  }, [areas]);
  const liveSlugSet = useMemo(
    () => new Set(areas.map((entry) => entry.slug)),
    [areas],
  );

  // ── unified item list ────────────────────────────────────────────────────
  const items = useMemo<UnifiedItem[]>(() => {
    const out: UnifiedItem[] = [];

    // 1. Assets (pictures, PDFs, uploaded files, links, video, audio, other)
    for (const asset of assets ?? []) {
      const assetTab = tabOfAsset(asset);
      const areaLabels = asset.areaSlugs.map((slug) => areaNames.get(slug) ?? slug);
      out.push({
        kind: "asset",
        id: asset.id,
        tab: assetTab,
        docSubtype: assetTab === "document" ? "file" : null,
        asset,
        areaSlugs: asset.areaSlugs,
        tags: asset.tags,
        searchText: [
          asset.name,
          asset.caption,
          asset.url ?? "",
          ...asset.tags,
          ...areaLabels,
        ]
          .join(" ")
          .toLowerCase(),
        sortKey: asset.createdAt || "",
      });
    }

    // 2. Special agent-owned context document: About Me
    if (snapshot) {
      const aboutBody = snapshot.map?.aboutMe ?? "";
      out.push({
        kind: "document",
        id: "about-me",
        tab: "document",
        docSubtype: "about-me",
        title: "About Me",
        subtitle: "Agent-owned context · Updated over time",
        excerpt:
          firstLineExcerpt(aboutBody) ||
          "Context your companion reads on every turn and evolves with you.",
        areaSlugs: [],
        tags: ["about-me", "agent-context"],
        locked: false,
        agentOwned: true,
        href: "/documents/about-me",
        searchText: `about me agent context profile ${aboutBody}`.toLowerCase(),
        sortKey: "9999-99-99",
      });
    }

    // 3. Authored Library Notes
    for (const note of notes) {
      const noteAreas = (note.domainSlugs ?? []).filter((slug) =>
        liveSlugSet.has(slug),
      );
      if ((note.domainSlugs ?? []).length > 0 && noteAreas.length === 0) {
        continue;
      }
      const areaLabels = noteAreas.map((slug) => areaNames.get(slug) ?? slug);
      out.push({
        kind: "document",
        id: `note-${note.id}`,
        tab: "document",
        docSubtype: "note",
        title: note.title || "Untitled",
        subtitle: areaLabels.length > 0 ? areaLabels.join(" · ") : "Vault note",
        excerpt: firstLineExcerpt(note.bodyMarkdown ?? ""),
        areaSlugs: noteAreas,
        tags: ["note"],
        locked: Boolean(note.locked),
        agentOwned: false,
        href: `/documents?note=${encodeURIComponent(note.id)}`,
        searchText: [note.title, ...areaLabels, "note"].join(" ").toLowerCase(),
        sortKey: note.updatedAt || note.createdAt || "",
      });
    }

    // 4. Ideal State documents
    for (const ideal of ideals) {
      out.push({
        kind: "document",
        id: `ideal-${ideal.id}`,
        tab: "document",
        docSubtype: "ideal",
        title: ideal.title,
        subtitle: "Ideal State",
        excerpt: "",
        areaSlugs: [],
        tags: ["ideal-state"],
        locked: false,
        agentOwned: false,
        href: `/documents?ideal=${encodeURIComponent(ideal.id)}`,
        searchText: `${ideal.title} ideal state`.toLowerCase(),
        sortKey: ideal.updatedAt || "",
      });
    }

    // 5. Project documents
    for (const project of projects) {
      if (project.domainSlug && !liveSlugSet.has(project.domainSlug)) continue;
      const areaSlugs = project.domainSlug ? [project.domainSlug] : [];
      const areaName = project.domainSlug
        ? areaNames.get(project.domainSlug) ?? project.domainSlug
        : "Vault";
      out.push({
        kind: "document",
        id: `project-${project.id}`,
        tab: "document",
        docSubtype: "project",
        title: project.title,
        subtitle: `Project · ${areaName}`,
        excerpt: "",
        areaSlugs,
        tags: ["project"],
        locked: false,
        agentOwned: false,
        href: `/documents?project=${encodeURIComponent(project.id)}`,
        searchText: `${project.title} project ${areaName}`.toLowerCase(),
        sortKey: project.updatedAt || "",
      });
    }

    // 6. Domain Doctrine documents (Beliefs & Premise, Principles, Vision & Desire, Purpose, Strategy)
    for (const domain of liveDomains) {
      for (const kind of DOCTRINE_ORDER) {
        const doc = domain.documents?.[kind as DocumentKind];
        if (!doc) continue;
        const kindLabel = DOCUMENT_KIND_LABELS[kind as DocumentKind];
        out.push({
          kind: "document",
          id: `doctrine-${domain.slug}-${kind}`,
          tab: "document",
          docSubtype: "doctrine",
          title: kindLabel,
          subtitle: domain.meta.name,
          excerpt: firstLineExcerpt(doc.bodyMarkdown ?? ""),
          areaSlugs: [domain.slug],
          tags: ["doctrine", kind],
          locked: Boolean(doc.locked),
          agentOwned: false,
          href: `/documents?doctrine=${encodeURIComponent(domain.slug)}:${kind}`,
          searchText: [
            kindLabel,
            doc.title,
            domain.meta.name,
            "doctrine",
            kind,
          ]
            .join(" ")
            .toLowerCase(),
          sortKey: doc.updatedAt || "",
        });
      }
    }

    // 7. Daily Journal entries
    for (const entry of journalEntries) {
      const weekday = weekdayOf(entry.date);
      const isToday = entry.date === today;
      const label = `${formatLocalIsoDayMonth(entry.date)}${isToday ? " · Today" : ""}`;
      out.push({
        kind: "journal",
        id: `journal-${entry.date}`,
        tab: "journal",
        docSubtype: null,
        date: entry.date,
        title: label,
        weekday: weekday || entry.date,
        excerpt: entry.excerpt || "",
        areaSlugs: [],
        tags: ["daily-journal"],
        href: `/documents/daily-journal?date=${encodeURIComponent(entry.date)}`,
        searchText: `${entry.date} ${label} ${weekday} ${entry.excerpt} daily journal`.toLowerCase(),
        sortKey: `${entry.date}T23:59:59.000Z`,
      });
    }

    // Newest first so recent uploads, notes, and journal entries lead.
    out.sort((a, b) => b.sortKey.localeCompare(a.sortKey));
    return out;
  }, [
    areaNames,
    assets,
    ideals,
    journalEntries,
    liveDomains,
    liveSlugSet,
    notes,
    projects,
    snapshot,
    today,
  ]);

  const counts = useMemo(() => {
    const base: Record<KindTab, number> = {
      all: items.length,
      image: 0,
      pdf: 0,
      document: 0,
      journal: 0,
      link: 0,
      other: 0,
    };
    for (const item of items) base[item.tab] += 1;
    return base;
  }, [items]);

  const docSubtypeCounts = useMemo(() => {
    const base: Record<DocSubtype, number> = {
      all: 0,
      note: 0,
      "about-me": 0,
      doctrine: 0,
      project: 0,
      ideal: 0,
      file: 0,
    };
    for (const item of items) {
      if (item.tab !== "document") continue;
      base.all += 1;
      if (item.docSubtype) base[item.docSubtype] += 1;
    }
    return base;
  }, [items]);

  const tags = useMemo(() => {
    const seen = new Set<string>();
    for (const item of items) {
      for (const entry of item.tags) seen.add(entry);
    }
    return [...seen].sort();
  }, [items]);

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return items.filter((item) => {
      if (tab !== "all" && item.tab !== tab) return false;
      if (tab === "document" && docSubtype !== "all" && item.docSubtype !== docSubtype) {
        return false;
      }
      if (area === "vault") {
        if (item.areaSlugs.length > 0) return false;
      } else if (area !== "all") {
        if (!item.areaSlugs.includes(area)) return false;
      }
      if (tag !== "all" && !item.tags.includes(tag)) return false;
      if (needle && !item.searchText.includes(needle)) return false;
      return true;
    });
  }, [items, tab, docSubtype, area, tag, query]);

  // ── uploads & creation ───────────────────────────────────────────────────
  const uploadFiles = useCallback(async (files: File[]): Promise<Asset[]> => {
    if (files.length === 0) return [];
    setUploading(true);
    setError(null);
    setNotice(null);
    const saved: Asset[] = [];
    let lastError: string | null = null;
    for (const file of files) {
      try {
        const prepared = await prepareAssetFile(file);
        const result = await api().assetsSave({
          bytes: prepared.bytes,
          mime: prepared.mime,
          name: prepared.name,
          width: prepared.width,
          height: prepared.height,
        });
        if (!result.ok) {
          lastError = result.error;
          continue;
        }
        saved.push(result.value);
      } catch (e) {
        lastError =
          e instanceof Error ? e.message : "That file could not be uploaded";
      }
    }
    if (saved.length > 0) {
      setAssets((prev) => [...(prev ?? []), ...saved]);
      setNotice(
        saved.length === 1
          ? `"${saved[0]!.name}" added to the library.`
          : `${saved.length} files added to the library.`,
      );
    }
    if (lastError) setError(lastError);
    setUploading(false);
    return saved;
  }, []);

  function onPickFiles(files: FileList | null) {
    if (!files || files.length === 0) return;
    void uploadFiles(Array.from(files));
  }

  async function addLink() {
    const url = linkUrl.trim();
    if (!url) {
      setError("A link needs a URL.");
      return;
    }
    setError(null);
    try {
      const result = await api().assetsSave({
        url,
        ...(linkName.trim() ? { name: linkName.trim() } : {}),
      });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setAssets((prev) => [...(prev ?? []), result.value]);
      setLinkOpen(false);
      setLinkUrl("");
      setLinkName("");
      setNotice(`"${result.value.name}" added to the library.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "That link could not be saved");
    }
  }

  async function createNewNote() {
    if (creatingNote) return;
    setCreatingNote(true);
    setError(null);
    try {
      const domainSlugs =
        area !== "all" && area !== "vault" ? [area] : [];
      const result = await api().libraryCreate({
        title: "Untitled",
        bodyMarkdown: "",
        domainSlugs,
      });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      navigate(`/documents?note=${encodeURIComponent(result.value.id)}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not create note");
    } finally {
      setCreatingNote(false);
    }
  }

  async function requestConsolidation() {
    if (consolidating) return;
    setConsolidating(true);
    setError(null);
    setNotice(null);
    try {
      const result = await api().libraryConsolidate();
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setConsolidationDecisionId(result.value.decisionId);
      setNotice(
        `Consolidation proposal filed for ${result.value.report.totals.files} file(s). Approve it in Decisions to move them into the unified Library.`,
      );
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "Could not propose library consolidation",
      );
    } finally {
      setConsolidating(false);
    }
  }

  // ── inline edits for assets ──────────────────────────────────────────────
  function replaceAsset(next: Asset) {
    setAssets((prev) =>
      prev ? prev.map((asset) => (asset.id === next.id ? next : asset)) : prev,
    );
  }

  function patchLocal(id: string, patch: Partial<Asset>) {
    setAssets((prev) =>
      prev
        ? prev.map((asset) => (asset.id === id ? { ...asset, ...patch } : asset))
        : prev,
    );
  }

  function queueWrite(
    id: string,
    input: { caption?: string; tags?: string[] },
  ) {
    const existing = editTimers.current.get(id);
    if (existing !== undefined) window.clearTimeout(existing);
    const timer = window.setTimeout(() => {
      editTimers.current.delete(id);
      void api()
        .assetsUpdate(id, input)
        .then((result) => {
          if (!result.ok) setError(result.error);
        })
        .catch((e: unknown) => {
          setError(e instanceof Error ? e.message : "That change was not saved");
        });
    }, EDIT_DELAY_MS);
    editTimers.current.set(id, timer);
  }

  function setCaption(id: string, caption: string) {
    patchLocal(id, { caption });
    queueWrite(id, { caption });
  }

  function setTags(id: string, raw: string) {
    const tagsNext = raw
      .split(",")
      .map((entry) => entry.trim().toLowerCase())
      .filter(Boolean);
    patchLocal(id, { tags: tagsNext });
    queueWrite(id, { tags: tagsNext });
  }

  async function tagArea(id: string, slug: string) {
    if (!slug) return;
    try {
      const result = await api().assetsLinkArea(id, slug);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      replaceAsset(result.value);
    } catch (e) {
      setError(e instanceof Error ? e.message : "That area was not linked");
    }
  }

  function removeAsset(asset: Asset) {
    ask({
      title: "Remove this asset?",
      message: `"${asset.name}" will be removed from the vault. A record that still cites it will refuse the removal.`,
      confirmLabel: "Remove asset",
      destructive: true,
      run: () => {
        void (async () => {
          setError(null);
          const result = await api().assetsDelete(asset.id);
          if (!result.ok) {
            setError(result.error);
            if (result.error.startsWith("That asset is still used by ")) {
              ask({
                title: "Asset is still in use",
                message: `${result.error} Unlink it from all referencing records and delete "${asset.name}" in one step?`,
                confirmLabel: "Unlink & delete",
                destructive: true,
                run: () => {
                  void (async () => {
                    setError(null);
                    const forced = await api().assetsDelete(asset.id, {
                      unlink: true,
                    });
                    if (!forced.ok) {
                      setError(forced.error);
                      return;
                    }
                    setAssets((prev) =>
                      prev ? prev.filter((entry) => entry.id !== asset.id) : prev,
                    );
                    setNotice(
                      `"${asset.name}" unlinked and removed from the library.`,
                    );
                  })();
                },
              });
            }
            return;
          }
          setAssets((prev) =>
            prev ? prev.filter((entry) => entry.id !== asset.id) : prev,
          );
          setNotice(`"${asset.name}" removed from the library.`);
        })();
      },
    });
  }

  // ── dropping files anywhere on the page ──────────────────────────────────
  function onDragEnter(event: DragEvent<HTMLDivElement>) {
    if (!event.dataTransfer?.types.includes("Files")) return;
    dragDepth.current += 1;
    setDragging(true);
  }

  function onDragLeave(event: DragEvent<HTMLDivElement>) {
    if (!event.dataTransfer?.types.includes("Files")) return;
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDragging(false);
  }

  function onDrop(event: DragEvent<HTMLDivElement>) {
    const files = Array.from(event.dataTransfer?.files ?? []);
    dragDepth.current = 0;
    setDragging(false);
    if (files.length === 0) return;
    event.preventDefault();
    void uploadFiles(files);
  }

  const total = items.length;
  const ready = assets !== null;
  const legacyFileCount = consolidation?.totals.files ?? 0;
  const legacyStoreSummary = useMemo(() => {
    if (!consolidation) return "";
    return consolidation.stores
      .filter((store) => store.files > 0)
      .map((store) => `${store.label}: ${store.files}`)
      .join(" · ");
  }, [consolidation]);

  return (
    <>
      <div
        className={`images-studio${dragging ? " images-studio--dragging" : ""}`}
        data-testid="library-studio"
        onDragEnter={onDragEnter}
        onDragLeave={onDragLeave}
        onDragOver={(event) => {
          if (event.dataTransfer?.types.includes("Files")) event.preventDefault();
        }}
        onDrop={onDrop}
      >
        <header className="images-studio__header">
          <WingEyebrow page="Library" />
          <h1 className="images-studio__title">Library</h1>
          <p className="images-studio__lead">
            All source material in your vault: pictures, PDFs, uploaded files,
            authored documents, About Me, daily journal entries, and links.
          </p>
          <p className="images-studio__crosslink">
            <Link to="/vision">Open the Vision page</Link> to write the vision
            board.
          </p>
        </header>

        {legacyFileCount > 0 ? (
          <div
            className="library-consolidation"
            role="status"
            data-testid="library-consolidation-banner"
          >
            <div className="library-consolidation__copy">
              <p className="library-consolidation__title">
                {legacyFileCount} vault {legacyFileCount === 1 ? "file" : "files"} (
                {formatAssetBytes(consolidation?.totals.bytes ?? 0)}) in older
                folders {legacyFileCount === 1 ? "is" : "are"} not indexed in
                Library yet.
              </p>
              {legacyStoreSummary ? (
                <p className="library-consolidation__detail">
                  {legacyStoreSummary}
                </p>
              ) : null}
              {consolidation?.blocked && consolidation.refusals[0] ? (
                <p className="library-consolidation__refusal">
                  Blocked: {consolidation.refusals[0].item} —{" "}
                  {consolidation.refusals[0].reason}
                </p>
              ) : null}
            </div>
            <div className="library-consolidation__actions">
              {consolidationDecisionId ? (
                <Button variant="primary" to="/decisions">
                  Review in Decisions
                </Button>
              ) : (
                <Button
                  variant="primary"
                  data-testid="library-consolidate-button"
                  disabled={consolidating || Boolean(consolidation?.blocked)}
                  onClick={() => void requestConsolidation()}
                >
                  {consolidating ? "Preparing…" : "Consolidate into Library"}
                </Button>
              )}
            </div>
          </div>
        ) : null}

        {error ? (
          <p
            className="images-studio__banner images-studio__banner--error"
            role="alert"
            data-testid="library-error"
          >
            {error}
          </p>
        ) : null}
        {notice ? (
          <p
            className="images-studio__banner"
            role="status"
            data-testid="library-notice"
          >
            {notice}{" "}
            {consolidationDecisionId ? (
              <Link to="/decisions">Open Decisions</Link>
            ) : null}
          </p>
        ) : null}

        <section
          className="images-library"
          aria-labelledby="library-heading"
          data-testid="library"
        >
          <div className="images-library__head">
            <h2 id="library-heading">Library</h2>
            <span className="images-library__count" data-testid="library-count">
              {total}
            </span>
            <div className="images-library__actions">
              <Button
                variant="outline"
                data-testid="library-new-note-button"
                onClick={() => void createNewNote()}
                disabled={creatingNote}
              >
                {creatingNote ? "Creating…" : "New note"}
              </Button>
              <Button
                variant="outline"
                to="/documents/daily-journal"
                data-testid="library-open-journal-button"
              >
                Today&apos;s journal
              </Button>
              <Button
                variant="outline"
                data-testid="library-link-button"
                onClick={() => setLinkOpen((open) => !open)}
              >
                Add link
              </Button>
              <Button
                variant="primary"
                data-testid="library-upload-button"
                onClick={() => fileInputRef.current?.click()}
                disabled={uploading}
              >
                {uploading ? "Uploading…" : "Upload files"}
              </Button>
            </div>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              hidden
              data-testid="library-file-input"
              onChange={(event) => {
                onPickFiles(event.target.files);
                event.target.value = "";
              }}
            />
          </div>

          {linkOpen ? (
            <form
              className="library-link-form"
              data-testid="library-link-form"
              onSubmit={(event) => {
                event.preventDefault();
                void addLink();
              }}
            >
              <input
                className="library-link-form__url"
                data-testid="library-link-url"
                type="url"
                value={linkUrl}
                placeholder="https://example.com"
                aria-label="Link URL"
                onChange={(event) => setLinkUrl(event.target.value)}
              />
              <input
                className="library-link-form__name"
                data-testid="library-link-name"
                type="text"
                value={linkName}
                placeholder="Name (optional)"
                aria-label="Link name"
                onChange={(event) => setLinkName(event.target.value)}
              />
              <Button
                variant="primary"
                type="submit"
                data-testid="library-link-save"
              >
                Save link
              </Button>
              <button
                type="button"
                className="image-card__action image-card__action--quiet"
                data-testid="library-link-cancel"
                onClick={() => {
                  setLinkOpen(false);
                  setLinkUrl("");
                  setLinkName("");
                }}
              >
                Cancel
              </button>
            </form>
          ) : null}

          <div className="library-filters">
            <div
              className="library-filters__tabs"
              role="tablist"
              aria-label="Filter by kind"
            >
              {TABS.map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  role="tab"
                  aria-selected={tab === entry.id}
                  className="library-filters__tab"
                  data-testid={`library-tab-${entry.id}`}
                  data-active={tab === entry.id}
                  onClick={() => setTab(entry.id)}
                >
                  {entry.label}
                  <span className="library-filters__tab-count">
                    {counts[entry.id]}
                  </span>
                </button>
              ))}
            </div>

            <div className="library-filters__controls">
              <label className="library-filters__field library-filters__field--search">
                <span className="library-sr-only">Search library</span>
                <input
                  type="search"
                  data-testid="library-search"
                  value={query}
                  placeholder="Filter by title, file, or tag…"
                  aria-label="Filter library"
                  onChange={(event) => setQuery(event.target.value)}
                />
              </label>

              <label className="library-filters__field">
                <span>Area</span>
                <select
                  data-testid="library-area-filter"
                  value={area}
                  onChange={(event) => setArea(event.target.value)}
                >
                  <option value="all">All</option>
                  <option value="vault">Vault</option>
                  {areas.map((entry) => (
                    <option key={entry.slug} value={entry.slug}>
                      {entry.name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="library-filters__field">
                <span>Tag</span>
                <select
                  data-testid="library-tag-filter"
                  value={tag}
                  onChange={(event) => setTag(event.target.value)}
                >
                  <option value="all">All</option>
                  {tags.map((entry) => (
                    <option key={entry} value={entry}>
                      {entry}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </div>

          {tab === "document" ? (
            <div
              className="library-subtabs"
              role="group"
              aria-label="Filter document type"
              data-testid="library-doc-subtypes"
            >
              {DOC_SUBTYPES.map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  className="library-subtabs__chip"
                  data-testid={`library-doc-subtype-${entry.id}`}
                  data-active={docSubtype === entry.id}
                  onClick={() => setDocSubtype(entry.id)}
                >
                  {entry.label}
                  <span className="library-filters__tab-count">
                    {docSubtypeCounts[entry.id]}
                  </span>
                </button>
              ))}
            </div>
          ) : null}

          <p className="images-library__hint">
            Drag files anywhere on this page, or use Upload. Click any document
            or journal card to open its editor.
          </p>

          {!ready ? (
            <p className="images-library__empty" data-testid="library-loading">
              Loading the library…
            </p>
          ) : visible.length === 0 ? (
            <div className="images-library__empty" data-testid="library-empty">
              <p className="images-library__empty-title">
                {total === 0
                  ? "Nothing here yet."
                  : "Nothing matches these filters."}
              </p>
              <p className="images-library__empty-hint">
                {total === 0
                  ? "Upload a file, add a link, or create a note to start the library."
                  : "Clear the search, area, or tag filter to see the rest."}
              </p>
            </div>
          ) : (
            <ul className="images-library__grid" data-testid="library-grid">
              {visible.map((item) => {
                if (item.kind === "document") {
                  return (
                    <li
                      className={`image-card image-card--entry${
                        item.agentOwned ? " image-card--special" : ""
                      }`}
                      key={item.id}
                      data-testid={`library-card-${item.id}`}
                      data-kind="document"
                      data-doc-subtype={item.docSubtype}
                    >
                      <Link className="library-entry-link" to={item.href}>
                        <div className="library-entry-link__top">
                          <span className="image-card__badge">
                            {DOC_SUBTYPE_LABELS[item.docSubtype]}
                          </span>
                          {item.agentOwned ? (
                            <span className="library-entry-link__tag library-entry-link__tag--agent">
                              Agent-owned
                            </span>
                          ) : null}
                          {item.locked ? (
                            <span className="library-entry-link__tag library-entry-link__tag--locked">
                              Locked
                            </span>
                          ) : null}
                        </div>
                        <span className="library-entry-link__title">
                          {item.title}
                        </span>
                        <span className="library-entry-link__subtitle">
                          {item.subtitle}
                        </span>
                        {item.excerpt ? (
                          <p className="library-entry-link__excerpt">
                            {item.excerpt}
                          </p>
                        ) : null}
                      </Link>
                    </li>
                  );
                }

                if (item.kind === "journal") {
                  return (
                    <li
                      className="image-card image-card--entry"
                      key={item.id}
                      data-testid={`library-card-${item.id}`}
                      data-kind="journal"
                      data-date={item.date}
                    >
                      <Link className="library-entry-link" to={item.href}>
                        <div className="library-entry-link__top">
                          <span className="image-card__badge">
                            Daily Journal
                          </span>
                          <span className="library-entry-link__tag">
                            {item.weekday}
                          </span>
                        </div>
                        <span className="library-entry-link__title">
                          {item.title}
                        </span>
                        {item.excerpt ? (
                          <p className="library-entry-link__excerpt">
                            {item.excerpt}
                          </p>
                        ) : (
                          <p className="library-entry-link__excerpt library-entry-link__excerpt--muted">
                            Open this day&apos;s journal entry
                          </p>
                        )}
                      </Link>
                    </li>
                  );
                }

                const { asset } = item;
                return (
                  <li
                    className="image-card"
                    key={asset.id}
                    data-testid={`library-card-${asset.id}`}
                    data-kind={asset.kind}
                  >
                    {asset.kind === "image" ? (
                      <div className="image-card__preview">
                        {urls[asset.id] ? (
                          <img
                            src={urls[asset.id]}
                            alt={asset.caption || asset.name}
                            loading="lazy"
                            width={asset.width ?? undefined}
                            height={asset.height ?? undefined}
                          />
                        ) : (
                          <span className="image-card__waiting">
                            {missing[asset.id]
                              ? "Missing from the vault"
                              : "Loading…"}
                          </span>
                        )}
                      </div>
                    ) : (
                      <div
                        className="image-card__file"
                        data-testid={`library-file-${asset.id}`}
                      >
                        <span className="image-card__badge">
                          {assetKindLabel(asset.kind)}
                        </span>
                        {asset.kind === "link" && asset.url ? (
                          <a
                            className="image-card__link"
                            href={asset.url}
                            target="_blank"
                            rel="noreferrer noopener"
                          >
                            {asset.url}
                          </a>
                        ) : (
                          <span className="image-card__filename">
                            {asset.name}
                          </span>
                        )}
                        {asset.kind !== "link" ? (
                          <span className="image-card__filesize">
                            {formatAssetBytes(asset.bytes)}
                          </span>
                        ) : null}
                      </div>
                    )}

                    <div className="image-card__body">
                      <input
                        className="image-card__caption"
                        data-testid={`library-caption-${asset.id}`}
                        value={asset.caption}
                        placeholder="Add a caption"
                        aria-label={`Caption for ${asset.name}`}
                        onChange={(event) =>
                          setCaption(asset.id, event.target.value)
                        }
                      />
                      <p className="image-card__meta">
                        {asset.name}
                        {asset.kind !== "link"
                          ? ` · ${formatAssetBytes(asset.bytes)}`
                          : ""}
                      </p>
                      <div className="image-card__fields">
                        <label className="image-card__field">
                          <span>Area</span>
                          <select
                            data-testid={`library-area-${asset.id}`}
                            value={asset.areaSlugs[0] ?? ""}
                            onChange={(event) =>
                              void tagArea(asset.id, event.target.value)
                            }
                          >
                            <option value="">Vault</option>
                            {asset.areaSlugs.map((slug) => (
                              <option key={slug} value={slug}>
                                {areaNames.get(slug) ?? slug}
                              </option>
                            ))}
                            {areas
                              .filter(
                                (entry) => !asset.areaSlugs.includes(entry.slug),
                              )
                              .map((entry) => (
                                <option key={entry.slug} value={entry.slug}>
                                  {entry.name}
                                </option>
                              ))}
                          </select>
                        </label>
                        <label className="image-card__field">
                          <span>Tags</span>
                          <input
                            type="text"
                            data-testid={`library-tags-${asset.id}`}
                            defaultValue={asset.tags.join(", ")}
                            placeholder="tag, tag"
                            aria-label={`Tags for ${asset.name}`}
                            onBlur={(event) =>
                              setTags(asset.id, event.target.value)
                            }
                            onKeyDown={(event) => {
                              if (event.key === "Enter") {
                                event.currentTarget.blur();
                              }
                            }}
                          />
                        </label>
                      </div>
                      <div className="image-card__actions">
                        <button
                          type="button"
                          className="image-card__action image-card__action--quiet"
                          data-testid={`library-remove-${asset.id}`}
                          onClick={() => removeAsset(asset)}
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>

      {dragging ? (
        <div
          className="images-studio__drop"
          data-testid="library-drop-overlay"
          aria-hidden="true"
        >
          Drop files to add them to the library
        </div>
      ) : null}

      {dialog}
    </>
  );
}
