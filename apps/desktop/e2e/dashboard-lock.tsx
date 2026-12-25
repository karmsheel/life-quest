/**
 * E2E harness page for the Dashboard page lock (`pages/HomePage`).
 *
 * HomePage is where the lock is a control rather than a rule: the board read
 * carries `locked`, the pin chrome and the Add-pin row are gone while it is set,
 * and the header toggle is the operator's only way to change it. That is what
 * this rig renders — the real page, with the IPC bridge stubbed.
 *
 * The bridge is a recording stub, deliberately small: every method the page
 * calls is listed, and anything else answers `{ ok: false }` and is NAMED in
 * `dashboardLockUnexpectedCalls` so a page that grows a new dependency fails the
 * run loudly instead of rendering a quietly empty board.
 *
 * The driver waits on `dashboardLockCommits`, bumped from an effect after React
 * has committed, so it never samples a half-painted page.
 */
import { StrictMode, useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import type {
  DomainRecord,
  Pin,
  PinBoardRead,
  SavedView,
  VaultSnapshot,
} from "@lifequest/vault-core";
import HomePage from "@/pages/HomePage";
import { ChatDockProvider } from "@/state/ChatDockProvider";
import { VaultProvider } from "@/state/VaultProvider";
import { applyAppSkin } from "./apply-app-skin";
import {
  installMockBridge,
  mockDomainRecord,
  mockVaultSettings,
  mockVaultSnapshot,
  ok,
} from "./mock-bridge";
import "@/styles/global.css";

// The app's own skin first: this rig judges the Dashboard the operator sees, so
// it has to paint in the palette they run rather than in the base tokens.
const skinName = applyAppSkin("dark");

/** The board the harness serves, and every write the page made. */
type BoardState = {
  pins: Pin[];
  locked: boolean;
};

type HarnessWindow = Window & {
  dashboardLockReady?: boolean;
  dashboardLockCommits?: number;
  dashboardLockCalls?: string[];
  dashboardLockUnexpectedCalls?: string[];
  dashboardLockState?: BoardState;
  dashboardLockSetBoard?: (pins: Pin[], locked: boolean) => boolean;
  dashboardLockRender?: (generation: number) => boolean;
  dashboardLockLockCalls?: { locked: boolean; boardSlug: string | null }[];
  dashboardLockPinWrites?: Pin[][];
  /** The skin the page painted in, so a driver can refuse an unstyled run. */
  dashboardLockSkin?: string;
};

const harness = window as HarnessWindow;

harness.dashboardLockCalls = [];
harness.dashboardLockUnexpectedCalls = [];
harness.dashboardLockLockCalls = [];
harness.dashboardLockPinWrites = [];

/** The board the page reads: two system pins and nothing else. */
const state: BoardState = {
  pins: [
    { id: "sys:goal-progress", kind: "system", system: "goal-progress" },
    { id: "sys:recent-log", kind: "system", system: "recent-log" },
  ],
  locked: false,
};
harness.dashboardLockState = state;

/** One live domain, so the Overview board has something to list views from. */
const SNAPSHOT: VaultSnapshot = mockVaultSnapshot({
  lifequest: {
    schemaVersion: 1,
    id: "harness-vault",
    name: "Harness",
    createdAt: "2026-01-01T00:00:00.000Z",
  },
  settings: mockVaultSettings({ hermesBaseUrl: "http://localhost:8642" }),
  domains: [mockDomainRecord("financial", { name: "Financial", meta: { sortOrder: 3 } })],
  map: null,
});

installMockBridge(
  {
    vaultGetSnapshot: () => ok(SNAPSHOT),
    vaultListRecent: () => [],
    domainGetActive: () => null,
    onVaultFileChanged: () => () => {},
    decisionList: () => ok([]),
    logList: () => ok([]),
    pageList: () => ok([]),
    viewList: () => ok([] as SavedView[]),
    kitList: () => ok([]),
    deadlineGetDismissed: () => ok(null),
    deadlineMaybeNotify: () => ok({ ok: true as const, notified: false, title: "", body: "" }),
    deadlineDismiss: () => ok(true as const),
    goalsApply: () => ok(SNAPSHOT),
    // The two calls this rig is about.
    pinsList: () => ok({ pins: state.pins, locked: state.locked } satisfies PinBoardRead),
    pinsSetLocked: (boardSlug, locked) => {
      const next = locked === true;
      harness.dashboardLockLockCalls!.push({
        locked: next,
        boardSlug: boardSlug ?? null,
      });
      state.locked = next;
      return ok({ pins: state.pins, locked: state.locked } satisfies PinBoardRead);
    },
    pinsSet: (_boardSlug, pins) => {
      harness.dashboardLockPinWrites!.push(pins);
      state.pins = pins;
      return ok({ applied: true as const, pins: state.pins, locked: state.locked });
    },
  },
  {
    defaults: false,
    onCall: (name) => harness.dashboardLockCalls!.push(name),
    onUnexpectedCall: (name) => harness.dashboardLockUnexpectedCalls!.push(name),
  },
);

/** Install a board before the page reads it; re-render with `renderDashboard`. */
harness.dashboardLockSetBoard = (pins, locked) => {
  state.pins = pins;
  state.locked = locked;
  return true;
};

function Harness({ generation }: { generation: number }) {
  const commits = useRef(0);
  useEffect(() => {
    commits.current += 1;
    harness.dashboardLockCommits = commits.current;
  }, [generation]);
  return (
    <MemoryRouter initialEntries={["/"]}>
      <VaultProvider>
        {/* The board's cards hand a card to the chat dock, so the dock has to be
            up: `useChatDock` throws without it. */}
        <ChatDockProvider>
          {/* `key` forces VaultProvider to re-read the board, so a driver can
              change the lock behind the page and see it applied. */}
          <HomePage key={generation} />
        </ChatDockProvider>
      </VaultProvider>
    </MemoryRouter>
  );
}

const root = createRoot(document.getElementById("root")!);

harness.dashboardLockRender = (generation) => {
  root.render(
    <StrictMode>
      <Harness generation={generation} />
    </StrictMode>,
  );
  return true;
};

harness.dashboardLockReady = true;
harness.dashboardLockSkin = skinName;
