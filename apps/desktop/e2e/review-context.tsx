/**
 * E2E harness for the Review wing's composer context.
 *
 * The claim this rig exists for is two-sided: on a Review cadence page the
 * composer starts with the screen *out* of context, and a chat bound to a
 * review says how many of that period's journal days it already carries. Both
 * halves live in `ChatPanel`/`ChatDockProvider`, so the rig mounts the real
 * panel inside the app's own three-pane layout with the real stylesheet, and
 * puts the chat and the review it is bound to in front of it exactly as the
 * vault snapshot does.
 *
 * The bridge is a stub (a dev-server page has no preload), and it is a
 * *recording* stub: every turn is stored with the instruction text main would
 * post, so "the kickoff did not quote the page" is a claim about what the model
 * would read rather than about a class on a button. The vault snapshot's
 * `reviews` array is the engine's index — the same binding `reviewSessions`
 * reads — so the chip appears for the chat the notebook names and for no
 * other.
 *
 * ── How this can fail (written before the assertions) ────────────────────────
 *
 *  1. The page pill is on when a Review cadence page opens, so the interview's
 *     first turn quotes the report being written back at the model.
 *  2. "Off by default" is only a paint: the turn still carries `pageContext`,
 *     or its instruction still quotes the screen.
 *  3. The exception leaks past the five cadence pages: Analytics or a normal
 *     page starts out of context too.
 *  4. The pill cannot be turned back on, so the operator who *does* want the
 *     screen in a review interview has no door.
 *  5. Walking to another page does not re-arm on the new page's default, so a
 *     review page's off state follows the operator around the app.
 *  6. The journal chip is bound to the route instead of the chat: it appears
 *     for a normal chat on a review page, or disappears when the interview is
 *     opened from another page.
 *  7. The chip counts the whole journal instead of the period, counts days
 *     outside the window, or lies about a daily interview's single day.
 *  8. The chip promises a send path it does not have: the days it names are not
 *     the days the pack carries (the cap is not applied), or it looks removable.
 *  9. The disclosure is unreachable: the trigger cannot be pressed, the days
 *     cannot be read, or Escape does not close it.
 */
import { StrictMode, useEffect } from "react";
import { createRoot } from "react-dom/client";
import {
  MemoryRouter,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from "react-router-dom";
import type { VaultSnapshot } from "@lifequest/vault-core";
import { ChatPanel } from "@/components/hermes/ChatPanel";
import { ChatDockProvider, useChatDock } from "@/state/ChatDockProvider";
import { VaultProvider } from "@/state/VaultProvider";
import {
  buildInstructions,
  type CompanionInstructionsInput,
} from "../electron/companion-client.ts";
import { applyAppSkin } from "./apply-app-skin";
import "@/styles/global.css";

const skinName = applyAppSkin("dark");

const ok = <T,>(value: T) => Promise.resolve({ ok: true as const, value });

/** The chats the dock can list. Three, so a switch can leave the interview. */
const SESSIONS = [
  {
    id: "session-weekly",
    title: "Weekly review",
    preview: "Let's assemble the week",
    lastActive: 1_700_000_003,
    pinned: false,
  },
  {
    id: "session-daily",
    title: "Daily review",
    preview: "Let's assemble the day",
    lastActive: 1_700_000_002,
    pinned: false,
  },
  {
    id: "session-other",
    title: "A normal chat",
    preview: "Unrelated",
    lastActive: 1_700_000_001,
    pinned: false,
  },
];

/**
 * The engine's review index, as the snapshot carries it: the weekly chat is
 * bound to one week's overall scope, the daily chat to one day, and the third
 * chat to nothing. The period is a real Monday, so the window helpers answer
 * the same dates the journal stub lists.
 */
const WEEKLY_PERIOD = "2026-11-02";
const DAILY_PERIOD = "2026-11-04";

const SNAPSHOT = {
  rootPath: "C:\\harness\\vault",
  lifequest: {
    schemaVersion: 1,
    id: "review-context-vault",
    name: "Review context",
    createdAt: "2026-01-01T00:00:00.000Z",
  },
  settings: {
    hermesBaseUrl: "http://localhost:8642",
    theme: "dark",
    weekStartDay: "monday",
    autoApproveInserts: [],
  },
  domains: [],
  agents: [],
  decisions: [],
  log: [],
  map: null,
  mapError: null,
  goals: [],
  goalsError: null,
  reviews: [
    {
      cadence: "weekly",
      period: WEEKLY_PERIOD,
      locked: false,
      scopes: {
        overall: { status: "draft", sessionId: "session-weekly" },
        health: { status: "draft", sessionId: null },
      },
    },
    {
      cadence: "daily",
      period: DAILY_PERIOD,
      locked: false,
      scopes: {
        overall: { status: "draft", sessionId: "session-daily" },
      },
    },
  ],
  planning: [],
  weeklyFileCount: 0,
} as unknown as VaultSnapshot;

/**
 * The journal window's answer, newest first as the engine writes it. The 30
 * October note is outside both windows and must never be named; the seven
 * November days are the weekly interview's material, and 4 November alone is
 * the daily's.
 */
const NOTES = [
  "2026-11-08",
  "2026-11-07",
  "2026-11-06",
  "2026-11-05",
  "2026-11-04",
  "2026-11-03",
  "2026-11-02",
  "2026-10-30",
].map((date) => ({
  date,
  createdAt: "2026-11-08T18:00:00.000Z",
  updatedAt: "2026-11-09T00:00:00.000Z",
  bodyMarkdown: `# ${date}\n\nWhat happened.`,
}));

/** One turn as the panel sent it, plus the instruction text main would post. */
type ChatCall = {
  sessionId: string;
  input: string;
  instructionsContext: CompanionInstructionsInput;
  instructions: string;
};

type HarnessWindow = Window & {
  __reviewContextCalls?: ChatCall[];
  reviewContextReady?: Promise<void>;
  reviewContextSkin?: string;
  reviewContextGo?: (to: string) => void;
  reviewContextPath?: string;
  /** Puts a card in the open chat, so the tray's card row can be judged. */
  reviewTrayAddCard?: () => void;
};

const harness = window as unknown as HarnessWindow;
harness.__reviewContextCalls = [];

const bridge: Record<string, unknown> = {
  // ── the vault the panel reads ─────────────────────────────────────────────
  vaultGetSnapshot: () => ok(SNAPSHOT),
  vaultListRecent: () => Promise.resolve([]),
  onVaultFileChanged: () => () => {},
  onVaultDataChanged: () => () => {},
  domainGetActive: () => ok(null),
  domainSetActive: () => ok(null),
  pinsList: () => ok({ pins: [], locked: false }),
  decisionList: () => ok([]),
  logList: () => ok([]),
  // The same window read the review pack makes: the engine's window is
  // oldest-first, narrowed to the period it asks for. This rig's notes are all
  // prose and in the past, so the engine's empty/future/unreadable filters have
  // nothing to drop here.
  dailyNoteWindow: (start: string, end: string) =>
    ok(
      NOTES.filter((note) => note.date >= start && note.date <= end).sort(
        (a, b) => a.date.localeCompare(b.date),
      ),
    ),
  // ChatPanel's receipt-store predicate: no picture is attached here.
  receiptReady: () => Promise.resolve({ ok: true as const, value: false }),
  deadlineGetDismissed: () => ok(false),
  deadlineMaybeNotify: () => ok(null),
  deadlineDismiss: () => ok(true),
  // ── the chat's own reads ──────────────────────────────────────────────────
  companionSessionsList: () => ok(SESSIONS.map((row) => ({ ...row }))),
  companionSessionMessages: () => ok([]),
  // No catalog, so the composer keeps its plain footer line: this rig is about
  // the context line, and a model row would only add noise.
  companionModelOptions: () =>
    Promise.resolve({ ok: false as const, error: "no catalog" }),
  companionChatStream: async (payload: {
    sessionId: string;
    input: string;
    instructionsContext: CompanionInstructionsInput;
  }) => {
    const call: ChatCall = {
      ...payload,
      instructions: buildInstructions(payload.instructionsContext),
    };
    harness.__reviewContextCalls = [
      ...(harness.__reviewContextCalls ?? []),
      call,
    ];
    return ok(true);
  },
  companionSessionCreate: () => ok(SESSIONS[0]),
  onCompanionStream: () => () => {},
};

(window as unknown as { lifequest: unknown }).lifequest = new Proxy(bridge, {
  get(target, prop) {
    const found = target[prop as string];
    if (found !== undefined) return found;
    return () => ok(null);
  },
  has: () => true,
});

// The dock restores its strip from localStorage. Seed the three chats so the
// landing opens the weekly interview, the same way a restart would.
window.localStorage.setItem(
  "lifequest.companion.openTabs",
  JSON.stringify({
    tabs: ["session-weekly", "session-daily", "session-other"],
    activeId: "session-weekly",
  }),
);
window.localStorage.setItem(
  "lifequest.companion.lastSessionId",
  "session-weekly",
);

/**
 * The report being written. If the page pill were left on, this is the text
 * that would ride the interview's first turn — which is exactly the pollution
 * the review default exists to stop.
 */
function WeeklyReviewScreen() {
  return (
    <section className="home-dashboard">
      <header className="home-dashboard__header">
        <h1 className="home-dashboard__title">Weekly review</h1>
        <p className="muted">2-8 Nov &apos;26 (W45)</p>
      </header>
      <p>Look-back, Keep, Change, Next-period intent.</p>
      <p>This page is the report being written.</p>
    </section>
  );
}

/** The one page in the Review wing that is deliberately not a cadence. */
function AnalyticsScreen() {
  return (
    <section className="home-dashboard">
      <header className="home-dashboard__header">
        <h1 className="home-dashboard__title">Analytics</h1>
      </header>
      <p>Every metric, period by period.</p>
    </section>
  );
}

function HomeScreen() {
  return (
    <section className="home-dashboard">
      <header className="home-dashboard__header">
        <h1 className="home-dashboard__title">Dashboard</h1>
      </header>
      <p>Your board.</p>
    </section>
  );
}

/**
 * The Dashboard normally puts cards in context by pressing a card. This rig
 * mounts no board (it is about the composer), so the one card a review chat
 * might carry is added through the dock's own door. The call is the same one
 * `HomePage` makes; only the gesture is missing.
 */
function TrayProbe() {
  const dock = useChatDock();
  useEffect(() => {
    harness.reviewTrayAddCard = () => {
      dock.toggleCardContext({
        pin: {
          id: "view:financial:weekly-expenses",
          kind: "view",
          domainSlug: "financial",
          viewId: "weekly-expenses",
          span: 1,
        },
        label: "Weekly expenses",
        boardSlug: "financial",
      });
    };
  }, [dock]);
  return null;
}

/** The seam the driver walks the app through. */
function RouterProbe() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  useEffect(() => {
    (window as unknown as HarnessWindow).reviewContextGo = (to: string) =>
      navigate(to);
  }, [navigate]);
  useEffect(() => {
    (window as unknown as HarnessWindow).reviewContextPath = pathname;
  }, [pathname]);
  return null;
}

const root = document.getElementById("root");
if (!root) throw new Error("#root missing from review-context.html");

createRoot(root).render(
  <StrictMode>
    <MemoryRouter initialEntries={["/review/weekly"]}>
      <VaultProvider>
        <ChatDockProvider>
          <RouterProbe />
          <TrayProbe />
          {/* The app's own three panes, so the join is judged where it lives. */}
          <div className="shell shell--chat-open">
            <div className="nav-rail">RAIL-CHROME-MARKER</div>
            <div className="shell__main">
              <div className="shell__content" data-page-context-root="">
                <Routes>
                  <Route
                    path="/review/weekly"
                    element={<WeeklyReviewScreen />}
                  />
                  <Route
                    path="/review/analytics"
                    element={<AnalyticsScreen />}
                  />
                  <Route path="/home" element={<HomeScreen />} />
                </Routes>
              </div>
            </div>
            <ChatPanel open onOpenChange={() => {}} />
          </div>
        </ChatDockProvider>
      </VaultProvider>
    </MemoryRouter>
  </StrictMode>,
);

harness.reviewContextSkin = skinName;

// The runner waits on this rather than on a timer. The composer is the floor:
// the journal chip is read asynchronously, so the driver waits for it with its
// own timeout and fails loudly if the binding never surfaces.
let settle: () => void = () => {};
const ready = new Promise<void>((resolve) => {
  settle = resolve;
});
harness.reviewContextReady = ready;

const waitForComposer = () => {
  const composer = document.querySelector(".chat-panel__composer-input");
  if (!composer) {
    requestAnimationFrame(waitForComposer);
    return;
  }
  settle();
};

requestAnimationFrame(waitForComposer);
