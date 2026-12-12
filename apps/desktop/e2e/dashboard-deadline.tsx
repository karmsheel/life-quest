/**
 * E2E harness page for the card that answers "what is coming?":
 *
 *   "The Subquadratic Contextmaxxing deadline (15 Dec) had to be found by hand —
 *    there is no surface that shows what is coming."
 *
 * This renders the REAL `pages/HomePage` over a stubbed bridge, so the deadline
 * pin is drawn by the real board, the real `DeadlineBanner`, the real lens and the
 * real `VaultProvider` snapshot. The stub only decides what the vault HOLDS: two
 * areas, two goals and a year of Life Map events — some inside the seven-day
 * horizon, one on the other side of it, one already past.
 *
 * That last pair is the instrument. The Life Map keeps history and the future in
 * one `events[]` array, so a surface that shows "what is coming" has to exclude
 * the past and stop at the horizon; a fixture with only upcoming events would pass
 * while the card listed a conference that finished last week.
 *
 * `dashboardDeadlineQuiet` is the second state: a vault where nothing is due. The
 * card must disappear — not draw an empty table — and it flips through the
 * provider's own `refresh()`, so the page re-reads a snapshot the way a vault
 * changed on disk would make it.
 */
import { StrictMode, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import type {
  DomainRecord,
  Pin,
  PinBoardRead,
  VaultSnapshot,
} from "@lifequest/vault-core";
import HomePage from "@/pages/HomePage";
import { ChatDockProvider } from "@/state/ChatDockProvider";
import { LiveDataProvider } from "@/state/LiveDataProvider";
import { VaultProvider, useVault } from "@/state/VaultProvider";
import { applyAppSkin } from "./apply-app-skin";
import "@/styles/global.css";

const skinName = applyAppSkin("dark");

/**
 * Render-time errors, kept where the driver can read them: a page that dies
 * during render never sets its ready flag, and "timed out waiting for
 * dashboardDeadlineReady" says nothing about why.
 */
const pageErrors: string[] = [];
window.addEventListener("error", (event) => {
  pageErrors.push(event.error?.stack ?? event.message ?? "unknown error");
});
window.addEventListener("unhandledrejection", (event) => {
  pageErrors.push(`unhandled rejection: ${String(event.reason)}`);
});

type Result<T> = { ok: true; value: T } | { ok: false; error: string };

const ok = <T,>(value: T): Result<T> => ({ ok: true, value });

const NOW = "2026-12-12T08:00:00.000Z";

/**
 * A local calendar date `offset` days from today, written the way the vault
 * writes one. Built on local noon so a timezone cannot slide the day, and local
 * rather than UTC because that is what `todayLocalIso` reads in the card.
 */
function dayOffset(offset: number): string {
  const at = new Date();
  at.setHours(12, 0, 0, 0);
  at.setDate(at.getDate() + offset);
  const year = at.getFullYear();
  const month = String(at.getMonth() + 1).padStart(2, "0");
  const day = String(at.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

const TODAY = dayOffset(0);
const PAST = dayOffset(-1);
const SOON = dayOffset(2);
const TRIGGER = dayOffset(3);
const LATER = dayOffset(9);

function area(slug: string, name: string, sortOrder: number): DomainRecord {
  return {
    slug,
    meta: {
      name,
      description: null,
      color: null,
      sortOrder,
      archivedAt: null,
      createdAt: NOW,
      updatedAt: NOW,
    },
    documents: {} as DomainRecord["documents"],
  };
}

const SYS = (system: string): Pin => ({
  id: `sys:${system}`,
  kind: "system",
  system: system as Extract<Pin, { kind: "system" }>["system"],
});

const SEED: Pin[] = [SYS("goal-progress"), SYS("deadline")];

const SNAPSHOT: VaultSnapshot = {
  rootPath: "C:\\harness\\vault",
  lifequest: {
    schemaVersion: 1,
    id: "harness-vault",
    name: "Harness",
    createdAt: "2026-01-01T00:00:00.000Z",
  },
  settings: {
    hermesBaseUrl: "http://localhost:8642",
    theme: "dark",
    weekStartDay: "monday",
    autoApproveInserts: [],
  },
  domains: [area("work", "Work", 4), area("health", "Health", 5)],
  agents: [],
  decisions: [],
  log: [],
  /**
   * The Life Map, in the shape `map.json` actually has: events hang off a year
   * record, which is why no saved view can read them. One event is already past
   * (`PAST`), one is today, one is the operator's own trigger two days later than
   * the past one, and one is beyond the horizon (`LATER`).
   */
  map: {
    dayTypes: [],
    defaultWeek: { dayTypeId: null, template: [] },
    years: [
      {
        year: Number(TODAY.slice(0, 4)),
        status: "open",
        events: [
          {
            id: "ev-retro",
            title: "Kickoff retro",
            date: PAST,
            notes: "",
            domainSlug: "work",
            goalId: null,
          },
          {
            id: "ev-review",
            title: "Design review",
            date: TODAY,
            notes: "",
            domainSlug: "health",
            goalId: null,
          },
          {
            id: "ev-contextmaxxing",
            title: "Subquadratic Contextmaxxing",
            date: TRIGGER,
            notes: "The deadline that had to be found by hand.",
            domainSlug: "work",
            goalId: null,
          },
          {
            id: "ev-planning",
            title: "Next quarter planning",
            date: LATER,
            notes: "",
            domainSlug: "work",
            goalId: null,
          },
        ],
        months: [],
        detachedWeeks: {},
      },
    ],
    tasks: [],
    liveDays: {},
    aboutMe: "",
  } as unknown as VaultSnapshot["map"],
  mapError: null,
  goals: [
    {
      id: "g-tax",
      name: "File the tax return",
      notes: "",
      status: "open",
      domainSlug: null,
      deadline: SOON,
      metric: null,
      target: null,
      definitionOfDone: "Return filed",
      current: null,
    },
    {
      id: "g-deck",
      name: "Ship the Q4 deck",
      notes: "",
      status: "open",
      domainSlug: "work",
      deadline: LATER,
      metric: null,
      target: null,
      definitionOfDone: null,
      current: null,
    },
  ],
  goalsError: null,
  // Read by the Act board's week pickers, which the dashboard's card popover
  // shares. Empty is the honest harness state: nothing is linked to a week item.
  years: [],
  reviews: [],
  planning: [],
  weeklyFileCount: 0,
};

/**
 * The vault after `dashboardDeadlineQuiet`: the same two areas and the same board,
 * and nothing due — the past event stays (it is history the map still holds), the
 * goal is outside the horizon.
 */
const QUIET: VaultSnapshot = {
  ...SNAPSHOT,
  goals: SNAPSHOT.goals.filter((goal) => goal.id === "g-deck"),
  map: {
    ...(SNAPSHOT.map as unknown as object),
    years: [
      {
        year: Number(TODAY.slice(0, 4)),
        status: "open",
        events: [
          {
            id: "ev-retro",
            title: "Kickoff retro",
            date: PAST,
            notes: "",
            domainSlug: "work",
            goalId: null,
          },
        ],
        months: [],
        detachedWeeks: {},
      },
    ],
  } as unknown as VaultSnapshot["map"],
};

const board: { pins: Pin[]; locked: boolean; quiet: boolean } = {
  pins: [...SEED],
  locked: false,
  quiet: false,
};

type HarnessWindow = Window & {
  dashboardDeadlineReady?: boolean;
  dashboardDeadlineSkin?: string;
  dashboardDeadlineCommits?: number;
  /** Every bridge method the page called, in order. */
  dashboardDeadlineCalls?: string[];
  dashboardDeadlineUnexpectedCalls?: string[];
  /** Every pin write the page made. Must stay empty: the card is read-only. */
  dashboardDeadlinePinWrites?: unknown[];
  /** Swap the vault for one where nothing is due, then re-read it. */
  dashboardDeadlineQuiet?: () => Promise<boolean>;
  /** Put the busy vault back. */
  dashboardDeadlineBusy?: () => Promise<boolean>;
  /** Re-read the vault snapshot, for a driver that changed the stub behind it. */
  dashboardDeadlineRefresh?: () => Promise<boolean>;
  /** Render-time errors, so a dead page reports why it died. */
  dashboardDeadlinePageErrors?: string[];
};

const harness = window as HarnessWindow;
harness.dashboardDeadlineCalls = [];
harness.dashboardDeadlineUnexpectedCalls = [];
harness.dashboardDeadlinePinWrites = [];
harness.dashboardDeadlinePageErrors = pageErrors;

/**
 * Every bridge method the page uses. A method that is not here is recorded and
 * answered `{ ok: false }`, so a page that grew a call this rig does not model
 * reports it by name instead of failing as a broken page.
 */
function bridge(): Record<string, (...args: unknown[]) => Promise<unknown>> {
  return {
    // A fresh object per read, like the real bridge: the provider compares
    // snapshots by identity, so one mutable object would make a refresh that
    // changed the vault look like a no-op.
    vaultGetSnapshot: async () => ok(structuredClone(board.quiet ? QUIET : SNAPSHOT)),
    vaultListRecent: async () => [],
    onVaultFileChanged: () => () => {},
    // `LiveDataProvider` subscribes on mount and RETURNS the unsubscribe as its
    // effect cleanup. A stub that answered this with an object would make React
    // throw "destroy is not a function" and the board would never draw.
    onVaultDataChanged: () => () => {},
    domainGetActive: async () => null,
    domainSetActive: async (slug: unknown) => ok(slug === null ? null : String(slug)),
    decisionList: async () => ok([]),
    logList: async () => ok([]),
    pageList: async () => ok([]),
    viewList: async () => ok([]),
    kitList: async () => ok([]),
    pinsList: async () =>
      ok({ pins: board.pins.slice(), locked: board.locked } satisfies PinBoardRead),
    pinsSet: async (_slug: unknown, pins: unknown) => {
      harness.dashboardDeadlinePinWrites!.push(pins);
      board.pins = pins as Pin[];
      return ok({ applied: true, pins: board.pins, locked: board.locked });
    },
    pinsSetLocked: async (_slug: unknown, locked: unknown) => {
      board.locked = locked === true;
      return ok({ pins: board.pins, locked: board.locked } satisfies PinBoardRead);
    },
    // The deadline card's only profile read: has the operator already dismissed
    // this surface today? No — the fixture is a fresh morning.
    deadlineGetDismissed: async () => ok(false),
    deadlineMaybeNotify: async () => ok(null),
    deadlineDismiss: async () => ok(true),
    goalsApply: async () => ok({}),
    // Nothing on this board writes the map; an apply would be a claim failing,
    // not an answer the card needs.
    mapApply: async (command: unknown) => ({
      ok: false,
      error: `the deadline card must not write the map: ${JSON.stringify(command)}`,
    }),
  };
}

const stubs = bridge();

(window as unknown as { lifequest: object }).lifequest = new Proxy(stubs, {
  get(target, prop) {
    if (typeof prop !== "string") return undefined;
    const found = target[prop];
    if (found) {
      return (...args: unknown[]) => {
        harness.dashboardDeadlineCalls!.push(prop);
        return found(...args);
      };
    }
    return (..._args: unknown[]) => {
      harness.dashboardDeadlineUnexpectedCalls!.push(prop);
      return Promise.resolve({ ok: false, error: `unexpected bridge call: ${prop}` });
    };
  },
});

/**
 * The provider's own `refresh`, published so the driver can make the page re-read
 * a vault that changed — the same door `vault:dataChanged` walks through.
 */
function VaultHandle() {
  const { refresh } = useVault();
  useEffect(() => {
    harness.dashboardDeadlineRefresh = () => refresh().then(() => true);
    harness.dashboardDeadlineQuiet = async () => {
      board.quiet = true;
      await refresh();
      return true;
    };
    harness.dashboardDeadlineBusy = async () => {
      board.quiet = false;
      await refresh();
      return true;
    };
    return () => {
      harness.dashboardDeadlineRefresh = undefined;
      harness.dashboardDeadlineQuiet = undefined;
      harness.dashboardDeadlineBusy = undefined;
    };
  }, [refresh]);
  return null;
}

function Harness() {
  useEffect(() => {
    harness.dashboardDeadlineReady = true;
    return () => {
      harness.dashboardDeadlineReady = false;
    };
  }, []);

  useEffect(() => {
    harness.dashboardDeadlineCommits = (harness.dashboardDeadlineCommits ?? 0) + 1;
  });

  /**
   * The app's own frame for the page. `AppShell` gives the routed page a
   * `.shell__content` that scrolls, and the board's hooks resolve the scrollport
   * by walking up from the grid; a harness that let the window scroll instead
   * would measure a different board.
   */
  return (
    <div
      className="shell__content"
      style={{ height: "100%", width: 1100, margin: "0 auto", overflowY: "auto" }}
    >
      <MemoryRouter initialEntries={["/home"]}>
        <VaultProvider>
          <LiveDataProvider>
            <ChatDockProvider>
              <VaultHandle />
              <HomePage />
            </ChatDockProvider>
          </LiveDataProvider>
        </VaultProvider>
      </MemoryRouter>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Harness />
  </StrictMode>,
);

// The skin name is published for the report only: the harness wears the shipped
// dark skin, so a picture from it is the product's paint and not a mock's.
if (skinName) harness.dashboardDeadlineSkin = skinName;
