import { useCallback, useEffect, useRef, useState } from "react";
import type { LifeEvent } from "@lifequest/vault-core";
import {
  actorDisplayName,
  recordVisible,
} from "@lifequest/vault-core/pure";
import { WingEyebrow } from "@/components/shell/WingEyebrow";
import { useVirtualRows } from "@/components/ui/useVirtualRows";
import { api } from "@/lib/ipc";
import { displayEventType } from "@/lib/log-event-copy";
import {
  useActiveDomain,
  useDomainLens,
} from "@/components/shell/useActiveDomain";

function formatWhen(iso: string): string {
  try {
    return new Date(iso).toLocaleString(undefined, {
      dateStyle: "medium",
      timeStyle: "short",
    });
  } catch {
    return iso;
  }
}

export function LifeLogFeed() {
  const lens = useDomainLens();
  const activeDomain = useActiveDomain();
  const [events, setEvents] = useState<LifeEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const tableRef = useRef<HTMLTableElement | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await api().logList();
      if (!result.ok) {
        setError(result.error);
        setEvents([]);
        return;
      }
      const list = result.value
        .filter((e) => recordVisible(lens, e.domainSlug))
        .slice()
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      setEvents(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load life log");
      setEvents([]);
    } finally {
      setLoading(false);
    }
  }, [lens]);

  useEffect(() => {
    void load();
  }, [load]);

  const { virtualized, startIndex, endIndex, topSpacerPx, bottomSpacerPx } = useVirtualRows({
    count: events.length,
    rowHeight: 36,
    overscan: 10,
    threshold: 100,
    containerRef: tableRef,
  });
  const renderedEvents = virtualized ? events.slice(startIndex, endIndex) : events;

  return (
    <div className="life-log-feed studio-sheet">
      <header className="life-log-feed__header studio-sheet__head">
        <div>
          <WingEyebrow page="Log" />
          <h1 className="stub-page__title studio-sheet__title">Log</h1>
          <p className="studio-sheet__lead">
            Append-only. Area, document, decision and agent events, newest first.
          </p>
        </div>
      </header>

      <div className="life-log-feed__toolbar studio-sheet__toolbar">
        <span className="muted life-log-feed__scope">
          {lens.kind === "overview"
            ? "Life"
            : `Scoped to: ${activeDomain?.meta.name ?? "area"}`}
        </span>
        <button
          type="button"
          className="btn"
          onClick={() => void load()}
          disabled={loading}
        >
          Refresh
        </button>
      </div>

      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}

      {loading ? (
        <p className="muted">Loading events…</p>
      ) : events.length === 0 ? (
        <p className="muted life-log-feed__empty">No events yet.</p>
      ) : (
        <section className="studio-panel" aria-labelledby="log-events-heading">
          <div className="studio-panel__head">
            <h2 id="log-events-heading">Events</h2>
            <span className="studio-panel__count">{events.length}</span>
          </div>
          <table className="life-log-table" ref={tableRef}>
            <thead>
              <tr>
                <th>When</th>
                <th>Type</th>
                <th>Summary</th>
                <th>Area</th>
              </tr>
            </thead>
            <tbody>
              {virtualized && topSpacerPx > 0 ? (
                <tr aria-hidden="true">
                  <td colSpan={4} style={{ height: topSpacerPx, padding: 0, border: 0 }} />
                </tr>
              ) : null}
              {renderedEvents.map((e) => (
                <tr
                  key={e.id}
                  className="life-log-event"
                  data-actor={e.actor ? actorDisplayName(e.actor) : undefined}
                >
                  <td className="life-log-event__when muted">
                    <time dateTime={e.createdAt}>{formatWhen(e.createdAt)}</time>
                  </td>
                  <td className="life-log-event__type">{displayEventType(e.type)}</td>
                  <td className="life-log-event__summary">
                    {e.summary}
                    {e.actor ? (
                      <span className="life-log-event__actor muted">
                        {" · "}{actorDisplayName(e.actor)}
                      </span>
                    ) : null}
                  </td>
                  <td className="life-log-event__domain muted">
                    {e.domainSlug ?? "unassigned"}
                  </td>
                </tr>
              ))}
              {virtualized && bottomSpacerPx > 0 ? (
                <tr aria-hidden="true">
                  <td colSpan={4} style={{ height: bottomSpacerPx, padding: 0, border: 0 }} />
                </tr>
              ) : null}
            </tbody>
          </table>
        </section>
      )}
    </div>
  );
}
