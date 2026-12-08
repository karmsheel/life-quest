import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import { Search } from "lucide-react";
import {
  SEARCH_KIND_LABELS,
  type SearchHit,
} from "@lifequest/vault-core/pure";
import { api } from "@/lib/ipc";

/**
 * Jump to a record by name, from anywhere.
 *
 * `Mod+K` opens a field over the app; typing asks the vault's title index and
 * Enter opens the record. Nothing is written: the answer is a list of records
 * the app already knows, plus the address that opens each one. The palette is
 * mounted once in the shell and fetches nothing until it is opened, so a vault
 * open never waits on it.
 */
export function CommandPalette() {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [active, setActive] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const requestId = useRef(0);

  const close = useCallback(() => {
    setOpen(false);
    setQuery("");
    setHits([]);
    setActive(0);
    setError(null);
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setOpen((current) => !current);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // Opening refreshes the index once, so a note renamed a moment ago is found
  // under its new title; the keystrokes after that ride the short-lived cache.
  useEffect(() => {
    if (!open) return;
    setQuery("");
    setHits([]);
    setActive(0);
    setError(null);
    inputRef.current?.focus();
    void Promise.resolve()
      .then(() => api().searchVault("", true))
      .catch(() => undefined);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const term = query.trim();
    if (!term) {
      setHits([]);
      setBusy(false);
      setError(null);
      return;
    }
    setBusy(true);
    const id = ++requestId.current;
    const timer = window.setTimeout(() => {
      void Promise.resolve()
        .then(() => api().searchVault(term))
        .then((result) => {
          if (id !== requestId.current) return;
          setBusy(false);
          if (!result.ok) {
            setError(result.error);
            setHits([]);
            return;
          }
          setHits(Array.isArray(result.value) ? result.value : []);
          setActive(0);
        })
        .catch(() => {
          if (id !== requestId.current) return;
          setBusy(false);
          setError("Search is unavailable.");
          setHits([]);
        });
    }, 120);
    return () => window.clearTimeout(timer);
  }, [query, open]);

  useEffect(() => {
    if (!open) return;
    document
      .getElementById(`command-palette-hit-${active}`)
      ?.scrollIntoView({ block: "nearest" });
  }, [active, open, hits]);

  const choose = useCallback(
    (hit: SearchHit | undefined) => {
      if (!hit) return;
      close();
      navigate(hit.route);
    },
    [close, navigate],
  );

  const hint = useMemo(
    () =>
      "Search notes, doctrine, pages, projects, goals, tasks, reviews and journals",
    [],
  );

  if (!open) return null;

  const term = query.trim();

  return createPortal(
    <div
      className="command-palette"
      role="dialog"
      aria-modal="true"
      aria-label="Search the vault"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <div
        className="command-palette__panel"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="command-palette__field">
          <Search size={15} aria-hidden className="command-palette__icon" />
          <input
            ref={inputRef}
            className="command-palette__input"
            data-testid="command-palette-input"
            type="text"
            role="combobox"
            aria-expanded={hits.length > 0}
            aria-controls="command-palette-results"
            aria-autocomplete="list"
            placeholder={hint}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown") {
                event.preventDefault();
                setActive((current) =>
                  Math.min(current + 1, Math.max(0, hits.length - 1)),
                );
              } else if (event.key === "ArrowUp") {
                event.preventDefault();
                setActive((current) => Math.max(0, current - 1));
              } else if (event.key === "Enter") {
                event.preventDefault();
                choose(hits[active]);
              } else if (event.key === "Escape") {
                event.preventDefault();
                close();
              }
            }}
          />
          <span className="command-palette__key" aria-hidden>
            Esc
          </span>
        </div>

        {term ? (
          <div className="command-palette__body">
            {error ? (
              <p className="command-palette__note" role="alert">
                {error}
              </p>
            ) : busy && hits.length === 0 ? (
              <p className="command-palette__note">Searching…</p>
            ) : hits.length === 0 ? (
              <p className="command-palette__note">
                Nothing matched “{term}”.
              </p>
            ) : (
              <ul
                id="command-palette-results"
                className="command-palette__results"
                role="listbox"
                aria-label="Results"
              >
                {hits.map((hit, index) => (
                  <li key={`${hit.kind}:${hit.id}`} role="presentation">
                    <button
                      type="button"
                      id={`command-palette-hit-${index}`}
                      role="option"
                      aria-selected={index === active}
                      className={
                        index === active
                          ? "command-palette__hit is-active"
                          : "command-palette__hit"
                      }
                      data-testid="command-palette-hit"
                      data-kind={hit.kind}
                      onMouseEnter={() => setActive(index)}
                      onClick={() => choose(hit)}
                    >
                      <span className="command-palette__hitKind">
                        {SEARCH_KIND_LABELS[hit.kind]}
                      </span>
                      <span className="command-palette__hitTitle">{hit.title}</span>
                      {hit.area ? (
                        <span className="command-palette__hitArea">{hit.area}</span>
                      ) : null}
                      {hit.detail ? (
                        <span className="command-palette__hitDetail">{hit.detail}</span>
                      ) : null}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : (
          <p className="command-palette__note">{hint}</p>
        )}
      </div>
    </div>,
    document.body,
  );
}
