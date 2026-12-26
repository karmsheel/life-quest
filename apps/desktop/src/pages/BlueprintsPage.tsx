import "@/styles/blueprints.css";
import { useEffect, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { DayTypes } from "@/components/blueprints/DayTypes";
import { DefaultWeek } from "@/components/blueprints/DefaultWeek";
import { RealWeek } from "@/components/blueprints/RealWeek";
import { WingEyebrow } from "@/components/shell/WingEyebrow";
import { Button } from "@/components/ui/Button";
import { useVault } from "@/state/VaultProvider";
import { useMapYear } from "@/state/MapYearProvider";
import { api } from "@/lib/ipc";
import { findYear, type MapCommand, type YearRecord } from "@lifequest/vault-core/map";
import type { Result } from "@lifequest/vault-core/pure";

type Tab = "rhythm" | "day-types" | "this-week";

const TABS: { id: Tab; label: string }[] = [
  { id: "rhythm", label: "Weekly rhythm" },
  { id: "day-types", label: "Day types" },
  { id: "this-week", label: "This week" },
];

/** Live years oldest→newest, then archives newest→oldest. */
function orderedYears(years: YearRecord[]): YearRecord[] {
  const live = years
    .filter((y) => y.status === "live")
    .sort((a, b) => a.year - b.year);
  const archive = years
    .filter((y) => y.status === "archive")
    .sort((a, b) => b.year - a.year);
  return [...live, ...archive];
}

export default function BlueprintsPage() {
  return <BlueprintsContent />;
}

function BlueprintsContent() {
  const { snapshot, refresh } = useVault();
  const { yearNum, setYearNum } = useMapYear();
  const map = snapshot?.map ?? null;
  const [tab, setTab] = useState<Tab>("rhythm");
  const [error, setError] = useState<string | null>(null);
  const [yearOpen, setYearOpen] = useState(false);
  const yearRef = useRef<HTMLDivElement | null>(null);
  const tabRefs = useRef<Record<Tab, HTMLButtonElement | null>>({
    rhythm: null,
    "day-types": null,
    "this-week": null,
  });

  useEffect(() => {
    if (!yearOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!yearRef.current?.contains(event.target as Node)) setYearOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setYearOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [yearOpen]);

  async function onCommand(command: MapCommand): Promise<Result<unknown>> {
    setError(null);
    const result = await api().mapApply(command);
    if (result.ok) {
      await refresh();
    } else {
      setError(result.error);
    }
    return result;
  }

  if (snapshot?.mapError && !map) {
    return (
      <p className="form-error" role="alert">
        {snapshot.mapError}
      </p>
    );
  }
  if (!map || yearNum == null) return <p className="muted">Loading map…</p>;
  const selected = findYear(map, yearNum);
  const years = orderedYears(map.years);
  const yearIndex = years.findIndex((y) => y.year === yearNum);
  const dayTypeCount =
    selected?.status === "archive" && selected.snapshot
      ? selected.snapshot.dayTypes.length
      : map.dayTypes.length;

  function stepYear(dir: -1 | 1) {
    if (years.length < 2) return;
    const next = years[(yearIndex + dir + years.length) % years.length];
    if (next) setYearNum(next.year);
  }

  function onTabKeyDown(
    event: ReactKeyboardEvent<HTMLButtonElement>,
    index: number,
  ) {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    event.preventDefault();
    const delta = event.key === "ArrowRight" ? 1 : -1;
    const next = TABS[(index + delta + TABS.length) % TABS.length];
    setTab(next.id);
    tabRefs.current[next.id]?.focus();
  }

  return (
    <div
      className={
        selected?.status === "archive"
          ? "blueprints is-archive studio-sheet"
          : "blueprints studio-sheet"
      }
    >
      <header className="studio-sheet__head">
        <div>
          <WingEyebrow page="Blueprints" />
          <h1 className="studio-sheet__title">Blueprints</h1>
          <p className="studio-sheet__lead">
            Your normal week, reusable day templates, and overrides for a
            specific week.
          </p>
        </div>
        <div className="studio-sheet__actions">
          <div className="bp-year" ref={yearRef}>
            <Button
              variant="ghost"
              className="bp-icon-btn"
              aria-label="Previous year"
              disabled={years.length < 2}
              onClick={() => stepYear(-1)}
            >
              <ChevronLeft size={15} aria-hidden />
            </Button>
            <button
              type="button"
              className="bp-year__label"
              aria-haspopup="listbox"
              aria-expanded={yearOpen}
              onClick={() => setYearOpen((was) => !was)}
            >
              {yearNum}
              {selected?.status === "archive" && (
                <span className="bp-year__tag">archive</span>
              )}
            </button>
            <Button
              variant="ghost"
              className="bp-icon-btn"
              aria-label="Next year"
              disabled={years.length < 2}
              onClick={() => stepYear(1)}
            >
              <ChevronRight size={15} aria-hidden />
            </Button>
            {yearOpen && (
              <div className="bp-year__menu" role="listbox" aria-label="Year">
                {years.map((y) => (
                  <button
                    key={y.year}
                    type="button"
                    role="option"
                    aria-selected={y.year === yearNum}
                    className={`bp-picker__option${
                      y.year === yearNum ? " is-selected" : ""
                    }`}
                    onClick={() => {
                      setYearNum(y.year);
                      setYearOpen(false);
                    }}
                  >
                    <span className="bp-picker__name">{y.year}</span>
                    {y.status === "archive" && (
                      <span className="bp-year__tag">archive</span>
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </header>

      {selected?.status === "archive" && (
        <p className="bp-archive-banner">Read-only archive</p>
      )}

      {error && (
        <div className="bp-error" role="alert">
          <span>{error}</span>
          <button
            type="button"
            className="bp-icon-btn bp-error__dismiss"
            aria-label="Dismiss error"
            onClick={() => setError(null)}
          >
            <X size={13} aria-hidden />
          </button>
        </div>
      )}

      <div className="bp-tabs" role="tablist" aria-label="Blueprints views">
        {TABS.map((t, index) => {
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              ref={(el) => {
                tabRefs.current[t.id] = el;
              }}
              id={`bp-tab-${t.id}`}
              type="button"
              role="tab"
              aria-selected={active}
              aria-controls={`bp-panel-${t.id}`}
              tabIndex={active ? 0 : -1}
              className={`bp-tab${active ? " is-active" : ""}`}
              onClick={() => setTab(t.id)}
              onKeyDown={(e) => onTabKeyDown(e, index)}
            >
              <span>{t.label}</span>
              {t.id === "day-types" && (
                <span className="bp-tab__count">{dayTypeCount}</span>
              )}
            </button>
          );
        })}
      </div>

      {selected && (
        <div
          className="bp-tabpanel"
          role="tabpanel"
          id={`bp-panel-${tab}`}
          aria-labelledby={`bp-tab-${tab}`}
        >
          {tab === "rhythm" && (
            <DefaultWeek state={map} year={selected} onCommand={onCommand} />
          )}
          {tab === "day-types" && (
            <DayTypes state={map} year={selected} onCommand={onCommand} />
          )}
          {tab === "this-week" && (
            <RealWeek state={map} year={selected} onCommand={onCommand} />
          )}
        </div>
      )}
    </div>
  );
}
