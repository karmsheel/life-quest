import { useState, type FormEvent } from "react";
import { Calendar, Lock, Plus, RefreshCw, Trash2, X } from "lucide-react";
import { COLOR_IDS, type ColorId } from "@lifequest/vault-core/map";
import {
  unlockedAreas,
  type CalendarAddInput,
  type CalendarProvider,
  type CalendarUpdateInput,
  type DomainRecord,
  type ExternalCalendarConfig,
} from "@lifequest/vault-core/pure";
import { Button } from "@/components/ui/Button";

type Props = {
  calendars: ExternalCalendarConfig[];
  domains: DomainRecord[];
  syncing: boolean;
  error: string | null;
  onAdd: (input: CalendarAddInput) => Promise<{ ok: true } | { ok: false; error: string }>;
  onUpdate: (
    id: string,
    patch: CalendarUpdateInput,
  ) => Promise<{ ok: true } | { ok: false; error: string }>;
  onRemove: (id: string) => Promise<{ ok: true } | { ok: false; error: string }>;
  onSync: (id?: string) => Promise<{ ok: true } | { ok: false; error: string }>;
  onClose?: () => void;
};

function formatSyncTime(iso: string | null): string {
  if (!iso) return "Not synced yet";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
}

export function CalendarSyncPanel({
  calendars,
  domains,
  syncing,
  error,
  onAdd,
  onUpdate,
  onRemove,
  onSync,
  onClose,
}: Props) {
  const [adding, setAdding] = useState(calendars.length === 0);
  const [provider, setProvider] = useState<CalendarProvider>("ics-url");
  const [name, setName] = useState("");
  const [calendarId, setCalendarId] = useState("primary");
  const [secret, setSecret] = useState("");
  const [color, setColor] = useState<ColorId>("blue");
  const [domainSlug, setDomainSlug] = useState("");
  const [formError, setFormError] = useState<string | null>(null);

  const liveAreas = unlockedAreas(domains);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) {
      setFormError("Calendar name is required.");
      return;
    }
    if (!secret.trim()) {
      setFormError(
        provider === "google"
          ? "Enter a Google Calendar OAuth access token."
          : "Enter an https:// ICS calendar URL.",
      );
      return;
    }
    setFormError(null);
    const res = await onAdd({
      provider,
      name: name.trim(),
      color,
      calendarId: provider === "google" ? calendarId.trim() || "primary" : "",
      domainSlug: domainSlug || null,
      secret: secret.trim(),
    });
    if (res.ok) {
      setName("");
      setSecret("");
      setCalendarId("primary");
      setDomainSlug("");
      setAdding(false);
    } else {
      setFormError(res.error);
    }
  }

  return (
    <section
      className="calendar-sync studio-panel"
      data-testid="calendar-sync-panel"
      aria-labelledby="calendar-sync-heading"
    >
      <div className="studio-panel__head calendar-sync__head">
        <div className="calendar-sync__title-row">
          <Calendar size={15} aria-hidden />
          <h2 id="calendar-sync-heading">Connected Calendars</h2>
          <span className="calendar-sync__badge">
            <Lock size={11} aria-hidden /> Read-only sync
          </span>
        </div>
        <div className="calendar-sync__head-actions">
          {calendars.length > 0 ? (
            <Button
              type="button"
              variant="outline"
              disabled={syncing}
              onClick={() => void onSync()}
              data-testid="calendar-sync-all"
            >
              <RefreshCw size={13} className={syncing ? "spin" : undefined} aria-hidden />
              {syncing ? "Syncing…" : "Sync all"}
            </Button>
          ) : null}
          <Button
            type="button"
            variant={adding ? "ghost" : "primary"}
            onClick={() => setAdding((v) => !v)}
            data-testid="calendar-add-toggle"
          >
            {adding ? (
              "Hide form"
            ) : (
              <>
                <Plus size={13} aria-hidden /> Connect calendar
              </>
            )}
          </Button>
          {onClose ? (
            <button
              type="button"
              className="calendar-sync__close"
              aria-label="Close connected calendars"
              onClick={onClose}
            >
              <X size={15} aria-hidden />
            </button>
          ) : null}
        </div>
      </div>

      <p className="muted calendar-sync__hint">
        Connect Google Calendar or any private ICS feed URL. Tokens and private feed URLs stay in OS
        secure storage — never in the vault — and synced events project onto Life Map and Daily
        Schedule as fixed read-only anchors.
      </p>

      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}

      {calendars.length > 0 ? (
        <ul className="calendar-sync__list" data-testid="calendar-sync-list">
          {calendars.map((cal) => (
            <li
              key={cal.id}
              className={`calendar-sync__row${cal.enabled ? "" : " is-disabled"}`}
              data-testid="calendar-sync-row"
              data-calendar-id={cal.id}
            >
              <span
                className="calendar-sync__swatch"
                style={{ background: `var(--map-${cal.color})` }}
                aria-hidden
              />
              <div className="calendar-sync__info">
                <div className="calendar-sync__name-line">
                  <strong>{cal.name}</strong>
                  <span className="calendar-sync__provider">
                    {cal.provider === "google" ? "Google Calendar" : "ICS URL"}
                  </span>
                  {cal.provider === "google" && cal.calendarId ? (
                    <span className="muted calendar-sync__calid">{cal.calendarId}</span>
                  ) : null}
                </div>
                <div className="calendar-sync__meta muted">
                  <span>{cal.eventCount} events</span>
                  <span aria-hidden>·</span>
                  <span>Synced {formatSyncTime(cal.lastSyncedAt)}</span>
                  {cal.domainSlug ? (
                    <>
                      <span aria-hidden>·</span>
                      <span>
                        Area:{" "}
                        {domains.find((d) => d.slug === cal.domainSlug)?.meta.name ??
                          cal.domainSlug}
                      </span>
                    </>
                  ) : null}
                </div>
                {cal.lastError ? (
                  <p className="form-error calendar-sync__row-error" role="alert">
                    {cal.lastError}
                  </p>
                ) : null}
              </div>
              <div className="calendar-sync__row-actions">
                <Button
                  type="button"
                  variant="ghost"
                  disabled={syncing}
                  onClick={() => void onUpdate(cal.id, { enabled: !cal.enabled })}
                >
                  {cal.enabled ? "Hide" : "Show"}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={syncing || !cal.enabled}
                  onClick={() => void onSync(cal.id)}
                  data-testid="calendar-sync-one"
                >
                  <RefreshCw size={12} aria-hidden /> Sync
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  disabled={syncing}
                  onClick={() => void onRemove(cal.id)}
                  aria-label={`Disconnect ${cal.name}`}
                  data-testid="calendar-remove"
                >
                  <Trash2 size={13} aria-hidden />
                </Button>
              </div>
            </li>
          ))}
        </ul>
      ) : null}

      {adding ? (
        <form
          className="calendar-sync__form"
          onSubmit={(e) => void handleSubmit(e)}
          data-testid="calendar-add-form"
        >
          <div className="calendar-sync__provider-pick ui-segmented" role="radiogroup" aria-label="Calendar provider">
            <button
              type="button"
              role="radio"
              aria-checked={provider === "ics-url"}
              className={`ui-segmented__option${provider === "ics-url" ? " is-active" : ""}`}
              onClick={() => setProvider("ics-url")}
              data-testid="calendar-provider-ics"
            >
              ICS URL (Apple / Google / Fastmail)
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={provider === "google"}
              className={`ui-segmented__option${provider === "google" ? " is-active" : ""}`}
              onClick={() => setProvider("google")}
              data-testid="calendar-provider-google"
            >
              Google Calendar API
            </button>
          </div>

          <div className="calendar-sync__grid">
            <label className="field">
              <span>Name</span>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={provider === "google" ? "Work Google Calendar" : "Personal iCloud"}
                data-testid="calendar-input-name"
                required
              />
            </label>

            <label className="field">
              <span>Area (optional)</span>
              <select
                value={domainSlug}
                onChange={(e) => setDomainSlug(e.target.value)}
                data-testid="calendar-input-area"
              >
                <option value="">All areas (Life)</option>
                {liveAreas.map((d) => (
                  <option key={d.slug} value={d.slug}>
                    {d.meta.name}
                  </option>
                ))}
              </select>
            </label>

            {provider === "google" ? (
              <>
                <label className="field">
                  <span>Google Calendar ID</span>
                  <input
                    value={calendarId}
                    onChange={(e) => setCalendarId(e.target.value)}
                    placeholder="primary"
                    data-testid="calendar-input-calid"
                  />
                </label>
                <label className="field">
                  <span>OAuth Access Token (stored in OS keyring)</span>
                  <input
                    type="password"
                    value={secret}
                    onChange={(e) => setSecret(e.target.value)}
                    placeholder="ya29.…"
                    data-testid="calendar-input-secret"
                    required
                  />
                </label>
              </>
            ) : (
              <label className="field calendar-sync__span2">
                <span>Private ICS Feed URL (https://, stored in OS keyring)</span>
                <input
                  type="password"
                  value={secret}
                  onChange={(e) => setSecret(e.target.value)}
                  placeholder="https://calendar.google.com/calendar/ical/…/basic.ics"
                  data-testid="calendar-input-secret"
                  required
                />
              </label>
            )}
          </div>

          <div className="calendar-sync__colors">
            <span className="muted">Color</span>
            <div className="calendar-sync__swatches" role="radiogroup" aria-label="Calendar color">
              {COLOR_IDS.map((cid) => (
                <button
                  key={cid}
                  type="button"
                  role="radio"
                  aria-checked={color === cid}
                  aria-label={cid}
                  className={`calendar-sync__color-btn${color === cid ? " is-active" : ""}`}
                  style={{ background: `var(--map-${cid})` }}
                  onClick={() => setColor(cid)}
                />
              ))}
            </div>
          </div>

          {formError ? (
            <p className="form-error" role="alert">
              {formError}
            </p>
          ) : null}

          <div className="calendar-sync__form-actions">
            <Button
              type="submit"
              variant="primary"
              disabled={syncing || !name.trim() || !secret.trim()}
              data-testid="calendar-submit"
            >
              {syncing ? "Connecting & syncing…" : "Connect & sync"}
            </Button>
            {calendars.length > 0 ? (
              <Button type="button" variant="ghost" onClick={() => setAdding(false)}>
                Cancel
              </Button>
            ) : null}
          </div>
        </form>
      ) : null}
    </section>
  );
}
