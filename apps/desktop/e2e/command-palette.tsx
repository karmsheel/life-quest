/**
 * E2E harness for the command palette (driven by `command-palette.electron.mjs`).
 *
 * The real `CommandPalette`, the real CSS and the real layout engine run in a
 * window; the vault's search read is stubbed, because the index itself is
 * proven by `tests/search-engine-e2e.test.ts` against a real vault. This page
 * measures the other half: the keystroke, the field, the rows, the keyboard
 * and the address a pick goes to.
 *
 * The ways it can fail are the rig's checks: the chord does not open it, the
 * field is not focused, a query does not reach the bridge, a result loses its
 * kind or area, the arrow keys/Enter do not move and open, Escape does not
 * close, a pick does not navigate, and a query with no match claims results.
 */
import { StrictMode, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, useLocation } from "react-router-dom";
import { CommandPalette } from "@/components/shell/CommandPalette";
import type { SearchHit } from "@lifequest/vault-core/pure";
import "@/styles/global.css";

type Call = { query: string; refresh: boolean };

const RESULTS: SearchHit[] = [
  {
    kind: "note",
    id: "note-atlas",
    title: "Atlas migration notes",
    area: "Business",
    route: "/documents?note=note-atlas",
    detail: null,
  },
  {
    kind: "project",
    id: "project-atlas",
    title: "Atlas",
    area: "Business",
    route: "/projects/project-atlas",
    detail: "Ship the Atlas migration",
  },
  {
    kind: "goal",
    id: "goal-atlas",
    title: "Ship Atlas this quarter",
    area: null,
    route: "/goals?goal=goal-atlas",
    detail: "Build the migration",
  },
];

const calls: Call[] = [];
(
  window as unknown as {
    lifequest: {
      searchVault: (query: string, refresh?: boolean) => Promise<unknown>;
    };
  }
).lifequest = {
  searchVault: (query: string, refresh?: boolean) => {
    calls.push({ query, refresh: refresh === true });
    const term = query.trim().toLowerCase();
    if (!term) return Promise.resolve({ ok: true as const, value: [] });
    return Promise.resolve({
      ok: true as const,
      value: RESULTS.filter(
        (hit) =>
          hit.title.toLowerCase().includes(term) ||
          (hit.detail ?? "").toLowerCase().includes(term) ||
          (hit.area ?? "").toLowerCase().includes(term),
      ),
    });
  },
};
(
  window as unknown as { paletteCalls: Call[]; paletteReady: boolean }
).paletteCalls = calls;

function Reporter() {
  const location = useLocation();
  useEffect(() => {
    (
      window as unknown as { paletteRoute: string }
    ).paletteRoute = `${location.pathname}${location.search}`;
  }, [location.pathname, location.search]);
  return null;
}

const root = document.getElementById("root");
if (!root) throw new Error("#root missing from command-palette.html");

createRoot(root).render(
  <StrictMode>
    <MemoryRouter initialEntries={["/home"]}>
      <Reporter />
      <CommandPalette />
    </MemoryRouter>
  </StrictMode>,
);

(
  window as unknown as { paletteReady: boolean }
).paletteReady = true;
