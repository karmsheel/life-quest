import { useCallback, useEffect, useMemo, useState } from "react";
import {
  CheckCircle2,
  Download,
  FolderOpen,
  Pin as PinIcon,
  RefreshCw,
  RotateCcw,
  Trash2,
  X,
} from "lucide-react";
import type {
  CatalogPackageView,
  ExtensionKind,
  ExtensionUpdateNotice,
  InstalledExtension,
} from "@lifequest/vault-core/pure";
import { api, hasBridgeMethod } from "@/lib/ipc";
import { Button } from "@/components/ui/Button";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { Toggle } from "@/components/ui/Toggle";
import { useTheme } from "@/components/theme/ThemeProvider";
import { useLiveDataTopics } from "@/state/LiveDataProvider";

type FilterKind = "all" | ExtensionKind;

function extKey(kind: ExtensionKind, id: string): string {
  return `${kind}:${id}`;
}

function mergeNotices(
  prev: ExtensionUpdateNotice[],
  incoming: ExtensionUpdateNotice[],
): ExtensionUpdateNotice[] {
  const seen = new Set<string>();
  const out: ExtensionUpdateNotice[] = [];
  for (const n of [...incoming, ...prev]) {
    const key = `${n.kind}:${n.id}:${n.toVersion}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(n);
    if (out.length >= 5) break;
  }
  return out;
}

export function ExtensionsCatalogSection() {
  const { keepThemeFile, keptFile } = useTheme();
  const live = useLiveDataTopics(["extensions", "pins"]);

  const [filter, setFilter] = useState<FilterKind>("all");
  const [installed, setInstalled] = useState<InstalledExtension[]>([]);
  const [catalog, setCatalog] = useState<CatalogPackageView[]>([]);
  const [pinnedIds, setPinnedIds] = useState<Set<string>>(new Set());
  const [checkedAt, setCheckedAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [confirmKey, setConfirmKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [notices, setNotices] = useState<ExtensionUpdateNotice[]>([]);

  const loadInstalledAndPins = useCallback(async () => {
    if (!hasBridgeMethod("extensionsList")) return;
    const [instRes, pinsRes] = await Promise.all([
      api().extensionsList(),
      hasBridgeMethod("pinsList") ? api().pinsList(null) : Promise.resolve({ ok: false as const, error: "" }),
    ]);
    if (instRes.ok) setInstalled(instRes.value);
    if (pinsRes.ok) {
      const ids = new Set(
        pinsRes.value.pins
          .filter((p) => p.kind === "extension-card")
          .map((p) => (p.kind === "extension-card" ? p.extensionId : "")),
      );
      setPinnedIds(ids);
    }
  }, []);

  const loadCatalog = useCallback(async (runAutoCheck = false) => {
    if (!hasBridgeMethod("extensionsCatalog")) return;
    setLoading(true);
    setError(null);
    try {
      let incomingNotices: ExtensionUpdateNotice[] = [];
      if (runAutoCheck && hasBridgeMethod("extensionsCheckUpdates")) {
        const checkRes = await api().extensionsCheckUpdates();
        if (checkRes.ok) {
          incomingNotices = checkRes.value.updated;
          if (checkRes.value.errors.length > 0) {
            setError(checkRes.value.errors.join(" · "));
          }
        } else {
          setError(checkRes.error);
        }
      }
      const catRes = await api().extensionsCatalog();
      if (catRes.ok) {
        setCatalog(catRes.value.packages);
        setCheckedAt(catRes.value.checkedAt);
        if (catRes.value.errors.length > 0) {
          setError(catRes.value.errors.join(" · "));
        }
      } else {
        setError(catRes.error);
      }
      await loadInstalledAndPins();
      if (incomingNotices.length > 0) {
        setNotices((prev) => mergeNotices(prev, incomingNotices));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [loadInstalledAndPins]);

  useEffect(() => {
    void loadInstalledAndPins();
  }, [loadInstalledAndPins, live]);

  useEffect(() => {
    void loadCatalog(false);
  }, [loadCatalog]);

  useEffect(() => {
    if (!hasBridgeMethod("onExtensionsUpdated")) return;
    return api().onExtensionsUpdated((incoming) => {
      if (incoming.length > 0) {
        void loadInstalledAndPins().then(() => {
          setNotices((prev) => mergeNotices(prev, incoming));
        });
      }
    });
  }, [loadInstalledAndPins]);

  const catalogByKey = useMemo(() => {
    const map = new Map<string, CatalogPackageView>();
    for (const pkg of catalog) map.set(extKey(pkg.kind, pkg.id), pkg);
    return map;
  }, [catalog]);

  const filteredInstalled = useMemo(
    () => installed.filter((ext) => filter === "all" || ext.kind === filter),
    [installed, filter],
  );

  const availableToInstall = useMemo(() => {
    const installedKeys = new Set(installed.map((ext) => extKey(ext.kind, ext.id)));
    return catalog.filter(
      (pkg) =>
        !installedKeys.has(extKey(pkg.kind, pkg.id)) &&
        (filter === "all" || pkg.kind === filter),
    );
  }, [catalog, installed, filter]);

  async function onInstallOrUpdate(pkg: CatalogPackageView) {
    const key = extKey(pkg.kind, pkg.id);
    setBusyKey(key);
    setError(null);
    setStatusNote(null);
    try {
      const res = await api().extensionsInstall({
        registryId: pkg.registryId,
        kind: pkg.kind,
        id: pkg.id,
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      if (res.value.notice) {
        setNotices((prev) => mergeNotices(prev, [res.value.notice!]));
      } else {
        setStatusNote(`Installed ${res.value.extension.manifest.name} v${res.value.extension.manifest.version} into your vault.`);
      }
      await loadCatalog(false);
    } finally {
      setBusyKey(null);
    }
  }

  async function onInstallLocal() {
    if (!hasBridgeMethod("extensionsInstallLocal")) return;
    setBusyKey("local");
    setError(null);
    setStatusNote(null);
    try {
      const res = await api().extensionsInstallLocal();
      if (!res.ok) {
        setError(res.error);
        return;
      }
      if (!res.value) return;
      setStatusNote(`Installed local ${res.value.kind} "${res.value.manifest.name}" v${res.value.manifest.version}.`);
      await loadCatalog(false);
    } finally {
      setBusyKey(null);
    }
  }

  async function onToggleSetting(
    ext: InstalledExtension,
    patch: { enabled?: boolean; autoUpdate?: boolean },
  ) {
    const key = extKey(ext.kind, ext.id);
    setBusyKey(key);
    setError(null);
    try {
      const res = await api().extensionsSetSettings(ext.kind, ext.id, patch);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      await loadInstalledAndPins();
    } finally {
      setBusyKey(null);
    }
  }

  async function onRollback(kind: ExtensionKind, id: string, historyId?: string | null) {
    const key = extKey(kind, id);
    setBusyKey(key);
    setError(null);
    setStatusNote(null);
    try {
      const res = await api().extensionsRollback(kind, id, historyId ?? null);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setStatusNote(
        `Rolled back ${res.value.manifest.name} to v${res.value.manifest.version}.`,
      );
      setNotices((prev) => prev.filter((n) => !(n.kind === kind && n.id === id)));
      await loadCatalog(false);
    } finally {
      setBusyKey(null);
    }
  }

  async function onRemove(ext: InstalledExtension) {
    const key = extKey(ext.kind, ext.id);
    if (confirmKey !== key) {
      setConfirmKey(key);
      return;
    }
    setConfirmKey(null);
    setBusyKey(key);
    setError(null);
    try {
      const res = await api().extensionsRemove(ext.kind, ext.id);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setStatusNote(`Removed ${ext.manifest.name} from this vault.`);
      await loadCatalog(false);
    } finally {
      setBusyKey(null);
    }
  }

  async function onPinCardToHome(ext: InstalledExtension) {
    const key = extKey(ext.kind, ext.id);
    setBusyKey(key);
    setError(null);
    try {
      const current = await api().pinsList(null);
      if (!current.ok) {
        setError(current.error);
        return;
      }
      if (current.value.locked) {
        setError("Unlock the Life dashboard before pinning a card.");
        return;
      }
      const already = current.value.pins.some(
        (p) => p.kind === "extension-card" && p.extensionId === ext.id,
      );
      if (already) return;
      const next = [
        ...current.value.pins,
        { id: `ext:${ext.id}`, kind: "extension-card" as const, extensionId: ext.id },
      ];
      const saved = await api().pinsSet(null, next);
      if (!saved.ok) {
        setError(saved.error);
        return;
      }
      setStatusNote(`Pinned ${ext.manifest.name} to your Life dashboard.`);
      await loadInstalledAndPins();
    } finally {
      setBusyKey(null);
    }
  }

  return (
    <section
      className="studio-panel extensions-catalog"
      aria-labelledby="extensions-catalog-heading"
      data-testid="extensions-catalog"
    >
      <div className="extensions-catalog__head">
        <div className="extensions-catalog__title-group">
          <div className="studio-panel__head">
            <h2 id="extensions-catalog-heading">Catalog</h2>
            <span className="studio-panel__count">
              {installed.length} installed
            </span>
          </div>
          <p className="extensions-catalog__lead">
            Install themes and sandboxed read-only dashboard cards into your vault without
            updating LifeQuest. Auto-update is off by default and set individually per item.
          </p>
        </div>

        <div className="extensions-catalog__controls">
          <SegmentedControl<FilterKind>
            ariaLabel="Filter catalog"
            size="sm"
            value={filter}
            onChange={setFilter}
            options={[
              { value: "all", label: "All" },
              { value: "card", label: "Cards" },
              { value: "theme", label: "Themes" },
            ]}
          />
          <Button
            variant="outline"
            data-testid="extensions-check-updates"
            disabled={loading}
            onClick={() => void loadCatalog(true)}
          >
            <RefreshCw size={13} aria-hidden />
            {loading ? "Checking…" : "Check updates"}
          </Button>
          <Button
            variant="ghost"
            data-testid="extensions-install-local"
            disabled={busyKey === "local"}
            onClick={() => void onInstallLocal()}
          >
            <FolderOpen size={13} aria-hidden />
            Install folder…
          </Button>
        </div>
      </div>

      {error ? (
        <p className="extensions-catalog__alert extensions-catalog__alert--error" role="alert" data-testid="extensions-error">
          {error}
        </p>
      ) : null}

      {statusNote ? (
        <p className="extensions-catalog__alert" role="status" data-testid="extensions-status">
          {statusNote}
        </p>
      ) : null}

      {notices.length > 0 ? (
        <div className="extensions-notices" data-testid="extensions-update-notices">
          {notices.map((notice) => (
            <div
              key={`${notice.kind}:${notice.id}:${notice.toVersion}`}
              className="extensions-notice"
              role="status"
              data-testid={`extension-update-notice-${notice.id}`}
            >
              <div className="extensions-notice__body">
                <CheckCircle2 size={15} className="extensions-notice__icon" aria-hidden />
                <div>
                  <strong className="extensions-notice__title">
                    {notice.automatic ? "Auto-updated" : "Updated"} {notice.name} ({notice.fromVersion} → {notice.toVersion})
                  </strong>
                  {notice.changelog ? (
                    <p className="extensions-notice__changelog">{notice.changelog}</p>
                  ) : null}
                </div>
              </div>
              <div className="extensions-notice__actions">
                <Button
                  variant="outline"
                  data-testid={`extension-notice-rollback-${notice.id}`}
                  onClick={() => void onRollback(notice.kind, notice.id, notice.historyId)}
                >
                  <RotateCcw size={12} aria-hidden />
                  Rollback
                </Button>
                <Button
                  variant="ghost"
                  aria-label={`Dismiss update notice for ${notice.name}`}
                  onClick={() =>
                    setNotices((prev) =>
                      prev.filter(
                        (n) =>
                          !(
                            n.kind === notice.kind &&
                            n.id === notice.id &&
                            n.toVersion === notice.toVersion
                          ),
                      ),
                    )
                  }
                >
                  <X size={13} aria-hidden />
                </Button>
              </div>
            </div>
          ))}
        </div>
      ) : null}

      {filteredInstalled.length > 0 ? (
        <div className="extensions-group" data-testid="extensions-installed-group">
          <h3 className="extensions-group__title">Installed in this vault</h3>
          <ul className="extensions-grid">
            {filteredInstalled.map((ext) => {
              const key = extKey(ext.kind, ext.id);
              const catalogEntry = catalogByKey.get(key) ?? null;
              const isBusy = busyKey === key;
              const confirming = confirmKey === key;
              const isPinned = ext.kind === "card" && pinnedIds.has(ext.id);
              const themeFile = `ext-${ext.id}.json`;
              const isThemeActive = ext.kind === "theme" && keptFile === themeFile;

              return (
                <li
                  key={key}
                  className="extension-item"
                  data-testid={`installed-extension-${ext.id}`}
                  data-version={ext.manifest.version}
                  data-auto-update={ext.autoUpdate ? "true" : "false"}
                >
                  <div className="extension-item__top">
                    <div>
                      <div className="extension-item__title-row">
                        <span className="extension-item__name">{ext.manifest.name}</span>
                        <span className="customization-card__pill">
                          {ext.kind === "card" ? "Card" : "Theme"}
                        </span>
                        <span className="extension-item__version">
                          v{ext.manifest.version}
                        </span>
                        {ext.manifest.overrides ? (
                          <span className="customization-card__pill customization-card__pill--active">
                            Replaces {ext.manifest.overrides}
                          </span>
                        ) : null}
                      </div>
                      {ext.manifest.description ? (
                        <p className="extension-item__desc">{ext.manifest.description}</p>
                      ) : null}
                      {ext.kind === "card" && ext.manifest.reads && ext.manifest.reads.length > 0 ? (
                        <p className="extension-item__meta">
                          Read-only access: {ext.manifest.reads.join(", ")}
                        </p>
                      ) : null}
                    </div>
                  </div>

                  {catalogEntry?.updateAvailable ? (
                    <div
                      className="extension-item__update-banner"
                      data-testid={`extension-update-available-${ext.id}`}
                    >
                      <div className="extension-item__update-copy">
                        <strong>Update available: v{catalogEntry.version}</strong>
                        {catalogEntry.changelog ? (
                          <span> — {catalogEntry.changelog}</span>
                        ) : null}
                      </div>
                      <Button
                        variant="primary"
                        disabled={isBusy}
                        data-testid={`extension-apply-update-${ext.id}`}
                        onClick={() => void onInstallOrUpdate(catalogEntry)}
                      >
                        Update
                      </Button>
                    </div>
                  ) : null}

                  <div className="extension-item__settings">
                    <div className="extension-item__setting">
                      <span className="extension-item__setting-label">Enabled</span>
                      <Toggle
                        checked={ext.enabled}
                        disabled={isBusy}
                        label={`Enable ${ext.manifest.name}`}
                        testId={`extension-enabled-toggle-${ext.id}`}
                        onChange={(next) => void onToggleSetting(ext, { enabled: next })}
                      />
                    </div>
                    <div className="extension-item__setting">
                      <span className="extension-item__setting-label">Auto-update</span>
                      <Toggle
                        checked={ext.autoUpdate}
                        disabled={isBusy}
                        label={`Auto-update ${ext.manifest.name}`}
                        testId={`extension-autoupdate-toggle-${ext.id}`}
                        onChange={(next) => void onToggleSetting(ext, { autoUpdate: next })}
                      />
                    </div>
                  </div>

                  <div className="extension-item__actions">
                    {ext.kind === "card" && !ext.manifest.overrides && ext.enabled ? (
                      <Button
                        variant="outline"
                        disabled={isBusy || isPinned}
                        data-testid={`extension-pin-${ext.id}`}
                        onClick={() => void onPinCardToHome(ext)}
                      >
                        <PinIcon size={12} aria-hidden />
                        {isPinned ? "Pinned on Life" : "Pin to Home"}
                      </Button>
                    ) : null}
                    {ext.kind === "theme" && ext.enabled ? (
                      <Button
                        variant="outline"
                        disabled={isBusy || isThemeActive}
                        data-testid={`extension-apply-theme-${ext.id}`}
                        onClick={() => void keepThemeFile(themeFile)}
                      >
                        {isThemeActive ? "Active theme" : "Use theme"}
                      </Button>
                    ) : null}
                    {ext.historyCount > 0 ? (
                      <Button
                        variant="ghost"
                        disabled={isBusy}
                        data-testid={`extension-rollback-${ext.id}`}
                        onClick={() => void onRollback(ext.kind, ext.id)}
                      >
                        <RotateCcw size={12} aria-hidden />
                        Rollback
                      </Button>
                    ) : null}
                    <Button
                      variant="ghost"
                      destructive={confirming}
                      disabled={isBusy}
                      data-testid={`extension-remove-${ext.id}`}
                      onClick={() => void onRemove(ext)}
                    >
                      <Trash2 size={12} aria-hidden />
                      {confirming ? "Remove?" : "Remove"}
                    </Button>
                    {confirming ? (
                      <Button
                        variant="ghost"
                        onClick={() => setConfirmKey(null)}
                      >
                        Cancel
                      </Button>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}

      <div className="extensions-group" data-testid="extensions-available-group">
        <div className="extensions-group__head">
          <h3 className="extensions-group__title">Available from catalog</h3>
          {checkedAt ? (
            <span className="extensions-group__checked muted">
              Official registry
            </span>
          ) : null}
        </div>
        {availableToInstall.length === 0 ? (
          <p className="extensions-catalog__empty muted">
            {loading
              ? "Loading catalog…"
              : installed.length > 0
                ? "Everything in this catalog filter is already installed."
                : "No catalog packages available right now."}
          </p>
        ) : (
          <ul className="extensions-grid">
            {availableToInstall.map((pkg) => {
              const key = extKey(pkg.kind, pkg.id);
              const isBusy = busyKey === key;
              return (
                <li
                  key={key}
                  className="extension-item"
                  data-testid={`catalog-extension-${pkg.id}`}
                >
                  <div className="extension-item__top">
                    <div>
                      <div className="extension-item__title-row">
                        <span className="extension-item__name">{pkg.name}</span>
                        <span className="customization-card__pill">
                          {pkg.kind === "card" ? "Card" : "Theme"}
                        </span>
                        <span className="extension-item__version">v{pkg.version}</span>
                        {pkg.overrides ? (
                          <span className="customization-card__pill">
                            Overrides {pkg.overrides}
                          </span>
                        ) : null}
                      </div>
                      {pkg.description ? (
                        <p className="extension-item__desc">{pkg.description}</p>
                      ) : null}
                      {pkg.kind === "card" && pkg.reads && pkg.reads.length > 0 ? (
                        <p className="extension-item__meta">
                          Read-only access: {pkg.reads.join(", ")}
                        </p>
                      ) : null}
                    </div>
                  </div>
                  <div className="extension-item__actions">
                    <Button
                      variant="primary"
                      disabled={isBusy || !pkg.compatible}
                      data-testid={`catalog-install-${pkg.id}`}
                      onClick={() => void onInstallOrUpdate(pkg)}
                    >
                      <Download size={12} aria-hidden />
                      {!pkg.compatible
                        ? `Requires v${pkg.minAppVersion}`
                        : isBusy
                          ? "Installing…"
                          : "Install"}
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
