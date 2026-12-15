import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type {
  AgentChoiceId,
  CompanionHarnessChanged,
  CompanionStatus,
  HarnessId,
  HarnessSummary,
} from "@/vite-env";
import { api } from "@/lib/ipc";
import { setHermesDefaultAvatars } from "@/lib/agent-avatars";

/**
 * The engine behind a choice.
 *
 * `HarnessId` is the transport's word — the two things the app can start — and
 * a vault with three Hermes agents still has two engines. Everything that talks
 * to main about a *running* companion (status matching, the session store, the
 * rail's copy) keeps reading `harness` as this engine, so a named agent never
 * has to be threaded through them.
 */
function engineOfChoice(id: AgentChoiceId): HarnessId {
  return id === "pi" ? "pi" : "hermes";
}

/** The Hermes profile a choice names, or null when it names none. */
function profileOfChoice(id: AgentChoiceId | null): string | null {
  if (!id || !id.startsWith("hermes:")) return null;
  const name = id.slice("hermes:".length).trim();
  return name || null;
}

type CompanionContextValue = {
  status: CompanionStatus | null;
  /** The BOOT is still resolving its first answer. Never true for a switch. */
  ensuring: boolean;
  /**
   * The choice a switch is moving to, or null. A switch is not a boot: the
   * studio stays on screen and only the chat column follows the new agent, so
   * this is what the switcher uses to show a pending mark instead of replacing
   * the page.
   */
  switching: AgentChoiceId | null;
  retry: () => Promise<void>;
  /**
   * Every agent this vault can talk to. One row per agent — `hermes:<profile>`
   * for each of the vault's Hermes agents, `pi` for the built-in one — and the
   * bare engines before a vault exists. Null until the first read.
   */
  harnesses: HarnessSummary[] | null;
  /**
   * Which engine is answering now: "pi" or "hermes". This is the engine, not
   * the choice, because every consumer that asks (the status bus, the session
   * store, the chat rail) is talking about a transport.
   */
  harness: HarnessId | null;
  /**
   * The exact choice answering now: `"pi"`, `"hermes"`, or `"hermes:<profile>"`.
   * This is what the dock's ring draws and what a profile switch from Settings
   * moves, so two Hermes agents in one vault are two visible choices rather
   * than one.
   */
  activeAgentId: AgentChoiceId | null;
  /**
   * Switch companion, persist it, and wait for it to come up.
   *
   * The agent scoping rules use this when they move a domain to its default
   * agent: the choice has to land before the next render reads it.
   */
  useHarness: (id: AgentChoiceId) => Promise<void>;
  /**
   * Switch from the open studio: flip the choice at once, let the target's
   * ensure finish in the background. The studio does not wait and is not
   * replaced while another agent boots.
   */
  switchHarness: (id: AgentChoiceId) => Promise<void>;
  /**
   * Re-read the agent list and the current status.
   *
   * Settings → Agents in this vault calls it after it adds or removes the
   * vault's Hermes agent: the vault's binding changed but the active harness
   * did not, so no status or harness push is coming and the dock's pill list
   * would stay stale.
   */
  refreshHarnesses: () => Promise<void>;
};

const CompanionContext = createContext<CompanionContextValue | null>(null);

export function CompanionProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<CompanionStatus | null>(null);
  const [ensuring, setEnsuring] = useState(true);
  const [switching, setSwitching] = useState<AgentChoiceId | null>(null);
  const [harnesses, setHarnesses] = useState<HarnessSummary[] | null>(null);
  const [harness, setHarness] = useState<HarnessId | null>(null);
  const [activeAgentId, setActiveAgentId] = useState<AgentChoiceId | null>(null);

  /** The engine the app is on, readable from effects that must not re-bind. */
  const harnessRef = useRef<HarnessId | null>(null);
  harnessRef.current = harness;
  /**
   * The exact choice the app is on, readable from effects that must not
   * re-bind. `harness` alone cannot answer "am I already on `hermes:coder`?"
   * once a vault holds two Hermes agents.
   */
  const activeAgentRef = useRef<AgentChoiceId | null>(null);
  activeAgentRef.current = activeAgentId;
  /** How many switches have been asked for: a stale answer must not land. */
  const switchSeq = useRef(0);
  /**
   * How many agent-list reads have been asked for: a read that started before a
   * switch names the agent the app was on, so its `active` flags must not
   * demote the choice the operator just made.
   */
  const listSeq = useRef(0);

  /**
   * A status is only the app's when it comes from the agent the app is on.
   *
   * The bus tags every status with its agent. A gateway restart from the agent
   * the operator left keeps running after the click, and its answer used to be
   * painted over the new agent — the switch then looked like it was
   * reconnecting, twice.
   */
  const acceptStatus = useCallback((next: CompanionStatus): boolean => {
    const current = harnessRef.current;
    if (!current) return true;
    if (next.harness && next.harness !== current) return false;
    return true;
  }, []);

  const applyStatus = useCallback(
    (next: CompanionStatus) => {
      if (!acceptStatus(next)) return;
      setStatus(next);
      // A `switching` status is the answer a switch gives while its ensure is
      // still running; the ensure's own verdict clears the pending mark.
      if (next.kind !== "switching") setSwitching(null);
    },
    [acceptStatus],
  );

  const retry = useCallback(async () => {
    setEnsuring(true);
    try {
      const next = await api().companionEnsure();
      applyStatus(next);
    } catch {
      applyStatus({ kind: "disconnected" });
    } finally {
      setEnsuring(false);
    }
  }, [applyStatus]);

  /**
   * Adopt one agent list: the rows, every Hermes Desktop picture they carry, and
   * whoever main says is answering.
   *
   * The pictures are recorded here rather than in each picker because the list
   * is the one read every surface shares: the dock's discs and Settings' roster
   * then draw the face Hermes Desktop already has for that profile without any
   * of them asking for it again. A row with no picture forgets that id, so a
   * profile whose picture was deleted in Hermes Desktop falls back to its mark.
   */
  const adoptHarnessList = useCallback((listed: HarnessSummary[]) => {
    setHarnesses(listed.length > 0 ? listed : null);
    const pictures: Record<string, string | null> = {};
    for (const entry of listed) pictures[entry.id] = entry.avatarDataUrl ?? null;
    setHermesDefaultAvatars(pictures);
    const answering = listed.find((entry) => entry.active);
    if (!answering) return;
    // Main's active flag is the answer to "which agent is this vault on", and it
    // moves when Settings adds, removes or switches a profile — no switch came
    // from this provider in that case, so the list is the only thing that can
    // move the dock's ring.
    const engine = engineOfChoice(answering.id);
    activeAgentRef.current = answering.id;
    setActiveAgentId(answering.id);
    harnessRef.current = engine;
    setHarness(engine);
  }, []);

  /**
   * Read the agent list, dropping an answer a newer read or a switch outran.
   *
   * `null` is "no answer worth applying" — a bridge that is not there (a harness
   * page's stub) or a read the app has already moved past. The pickers keep what
   * they already show in that case.
   */
  const readHarnesses = useCallback(async (): Promise<HarnessSummary[] | null> => {
    const seq = ++listSeq.current;
    try {
      const listed = await api().companionHarnesses();
      if (seq !== listSeq.current) return null;
      // A harness page's bridge is partial; anything that is not the list this
      // method promises leaves the picker absent rather than taking the screen
      // down with it.
      if (!Array.isArray(listed)) return null;
      adoptHarnessList(listed);
      return listed;
    } catch {
      // No bridge: the picker keeps what it already shows.
      return null;
    }
  }, [adoptHarnessList]);

  /** The agents, and which one is answering. Read once, at boot. */
  useEffect(() => {
    void readHarnesses();
  }, [readHarnesses]);

  /**
   * Mark the agent the provider just moved to as active in the picker list.
   *
   * Only when the list already carries that agent. The list is main's
   * synchronous view of "which agents this vault can talk to", and it is
   * replaced wholesale by every re-read; a mark for an agent the current list
   * does not have — the harness-changed push for a vault whose Hermes agent was
   * just added, or a switch racing that read — must not demote the only agent
   * the stale list can show. Demoting it would leave the switcher with no active
   * agent for a frame, and `AgentsProvider`'s "an agent scoped away is not left
   * answering" fallback reads that as "nothing is active" and switches back to
   * Pi, overwriting the vault's binding in main. The ring itself still moves:
   * the switcher draws `harness` as active whether or not the row says so, and
   * the re-read below settles the flags.
   */
  const markActive = useCallback((id: AgentChoiceId) => {
    setHarnesses((prev) => {
      if (!prev) return prev;
      if (!prev.some((entry) => entry.id === id)) return prev;
      return prev.map((entry) => ({ ...entry, active: entry.id === id }));
    });
  }, []);

  /**
   * Adopt the agent a direct answer names.
   *
   * The boot read is a round trip, and main may have answered it after moving
   * the app to Pi (an unavailable Hermes falls back). The invoke reply can win
   * the race against the harness-changed push, and `applyStatus` would then drop
   * Pi's own status as a stale answer from the agent it just left — leaving the
   * app on a dead Hermes with Pi's status in hand. A status that NAMES its agent
   * is authoritative about who is answering now.
   *
   * A status names the ENGINE, never the profile: a fallback off `hermes:coder`
   * onto Pi is a move to `pi`, and the exact choice becomes the engine because
   * the profile it named belongs to the agent that failed.
   */
  const adoptAnswerHarness = useCallback(
    (next: CompanionStatus) => {
      const id = next.harness;
      if (id !== "pi" && id !== "hermes") return;
      const choice = activeAgentRef.current;
      if (choice && engineOfChoice(choice) !== id) {
        activeAgentRef.current = id;
        setActiveAgentId(id);
      }
      if (harnessRef.current === id) return;
      harnessRef.current = id;
      setHarness(id);
      markActive(id);
    },
    [markActive],
  );

  /**
   * The BOOT read, and only the boot read.
   *
   * It asks main to fall back to Pi when an automatically chosen Hermes cannot
   * start, and it adopts whichever agent the answer names. The studio no longer
   * waits on this — it opens on the companion's own schedule — but the agent in
   * front must end up on the one that can answer, not on the one that failed.
   * Settings' `retry` deliberately does not ask for the fallback: Recheck is the
   * operator diagnosing the agent they picked.
   */
  const bootRetry = useCallback(async () => {
    setEnsuring(true);
    try {
      const next = await api().companionEnsure({ fallBackToPi: true });
      adoptAnswerHarness(next);
      applyStatus(next);
    } catch {
      applyStatus({ kind: "disconnected" });
    } finally {
      setEnsuring(false);
    }
  }, [adoptAnswerHarness, applyStatus]);

  /**
   * Re-read the agent list and the status.
   *
   * The list is main's synchronous answer to "which agents can this vault talk
   * to", so it is re-read whenever the vault's binding changes — a fresh Hermes
   * agent makes the row appear, a removed one makes it disappear, and a profile
   * switch moves the active flag. That is also how a switch made in Settings or
   * in the dock's own menu reaches the ring, because the push that follows it
   * names the engine and not the profile. A failure is silence, not a banner:
   * the pickers keep what they already show.
   */
  const refreshHarnesses = useCallback(async () => {
    try {
      const [, status] = await Promise.all([readHarnesses(), api().companionStatus()]);
      if (status) applyStatus(status);
    } catch {
      // No bridge, or a read that failed: the page keeps what it knows.
    }
  }, [applyStatus, readHarnesses]);

  /**
   * Switch companion, and wait for the answer.
   *
   * The agent scoping rules use this when a domain names a default agent: the
   * choice has to be the running one before the next render reads it, and a
   * failure is the agent's own sentence on the rail.
   */
  const useHarness = useCallback(
    async (id: AgentChoiceId) => {
      const engine = engineOfChoice(id);
      // An agent-list read already in flight names the agent being left; its
      // active flag must not land on top of this choice.
      listSeq.current += 1;
      setEnsuring(true);
      try {
        const next = await api().companionUseHarness(id);
        // The ref is assigned during render, so it still names the agent being
        // left here. Point it at the new one BEFORE the answer is applied, or
        // the boot path's own status is dropped as a stale answer from another
        // agent — which left a fresh install on the wrong copy (Hermes's failure
        // where Pi's setup form belongs).
        activeAgentRef.current = id;
        setActiveAgentId(id);
        harnessRef.current = engine;
        setHarness(engine);
        markActive(id);
        applyStatus(next);
      } catch {
        applyStatus({ kind: "disconnected", harness: engine });
      } finally {
        setEnsuring(false);
      }
    },
    [applyStatus, markActive],
  );

  /**
   * Switch companion from the open studio — the fast path.
   *
   * The choice flips in the same commit as the click: the switcher's ring, the
   * chat rail and the tab strip move to the new agent at once, and the agent's
   * own boot finishes in the main process. `ensuring` is deliberately NOT set:
   * it is the boot flag, and the rail's "still coming up" copy reads it.
   *
   * `id` is a CHOICE, so `hermes:coder` and `hermes:writer` are two different
   * switches even though both start the Hermes engine. The status painted
   * meanwhile is tagged with the engine, because that is what the transport and
   * the status bus speak.
   */
  const switchHarness = useCallback(
    async (id: AgentChoiceId) => {
      // Already there, or already on its way there: a second click is not a
      // second switch, and the agent's ensure must not be asked twice.
      if (activeAgentRef.current === id) return;
      const previous = activeAgentRef.current;
      const engine = engineOfChoice(id);
      const seq = ++switchSeq.current;
      listSeq.current += 1;
      activeAgentRef.current = id;
      setActiveAgentId(id);
      harnessRef.current = engine;
      setHarness(engine);
      markActive(id);
      setSwitching(id);
      setStatus((prev) => {
        // Keep what is known only when it is already this agent's answer;
        // anything else becomes the honest "coming up" status. Two Hermes
        // agents are two agents, so a ready status from `hermes:brook` is not
        // `hermes:coder`'s answer.
        if (
          prev &&
          prev.harness === engine &&
          prev.kind !== "switching" &&
          profileOfChoice(previous) === profileOfChoice(id)
        ) {
          return prev;
        }
        return { kind: "switching", harness: engine };
      });
      try {
        // The e2e harness pages mount this provider over a PARTIAL bridge stub.
        // A stub from before the fast switch still has the boot call, so the
        // switcher keeps working there instead of throwing into a disconnect.
        const bridge = api();
        const next =
          typeof bridge.companionSwitchHarness === "function"
            ? await bridge.companionSwitchHarness(id)
            : await bridge.companionUseHarness(id);
        if (switchSeq.current !== seq) return;
        // The invoke answers at once; when it answers `switching` that is only
        // the ack of the flip this provider already painted. Applying it back
        // after the background ensure has settled would re-open the pending mark
        // with nothing left to clear it.
        if (next.kind !== "switching") applyStatus(next);
      } catch {
        if (switchSeq.current !== seq) return;
        applyStatus({ kind: "disconnected", harness: engine });
      }
    },
    [applyStatus, markActive],
  );

  useEffect(() => {
    void bootRetry();
  }, [bootRetry]);

  /**
   * The status can move after it was first reported: the model probe answers a
   * round-trip after the ready status, so a retired model's warning lands here
   * rather than being lost. Subscribing for the life of the app is enough —
   * `setStatus` is the same value every consumer reads.
   */
  useEffect(() => {
    try {
      return api().onCompanionStatusChanged((next) => applyStatus(next));
    } catch {
      // No bridge (a harness page): nothing to subscribe to.
      return undefined;
    }
  }, [applyStatus]);

  /**
   * The vault that just opened applied its own agent binding.
   *
   * A vault switch can change which companion is in front without this provider
   * ever being asked to switch — the main process applied the vault's binding and
   * pushed the result. So the provider follows the push: the harness state, the
   * picker's active mark, and a re-read of the harness list and the status (the
   * list and the binding are per vault, so both moved). It has to happen even
   * when the harness id did not change: a Pi-to-Pi vault switch keeps the id but
   * not necessarily the active flags.
   *
   * The push is part of the main-process contract; a harness page's partial
   * bridge may not have it, and then this provider behaves exactly as before.
   */
  useEffect(() => {
    const bridge = api();
    // The bridge type promises the method, but a harness page mounts this
    // provider over a partial stub, so the runtime check is the real guard.
    if (typeof bridge.onCompanionHarnessChanged !== "function") return undefined;
    const apply = (payload: CompanionHarnessChanged) => {
      const next = payload?.harness;
      if (next !== "pi" && next !== "hermes") return;
      // The ref first: any status the new agent is publishing right now must be
      // accepted as its own, not dropped as a stale answer from the agent left.
      const choice = activeAgentRef.current;
      if (!choice || engineOfChoice(choice) !== next) {
        activeAgentRef.current = next;
        setActiveAgentId(next);
      }
      harnessRef.current = next;
      setHarness(next);
      markActive(next);
      // The vault open applied the binding but the agent's ensure is still
      // running in the background, and the status bus will only say so when it
      // gets there. Marking the switch here is what keeps the chat store from
      // painting a failed list read as an error: it sees `switching` and waits
      // for the ready status, which clears the mark (applyStatus does that for
      // any non-switching answer from this agent).
      setSwitching((prev) => (prev && engineOfChoice(prev) === next ? prev : next));
      // The harness list itself can change on a vault open (Hermes is offered
      // only when the vault has a Hermes agent), and the status read is the
      // verdict at the moment the push arrived.
      void refreshHarnesses();
    };
    try {
      const off = bridge.onCompanionHarnessChanged(apply);
      // The preload returns the unsubscribe. A harness page's proxy stub answers
      // every unknown method with a function that resolves a Promise, so a
      // subscription it does not know about comes back as a Promise — and React
      // would call that Promise as this effect's cleanup ("destroy is not a
      // function"), taking the whole page down. Only a real unsubscribe is
      // returned; anything else means this bridge has no such push.
      return typeof off === "function" ? off : undefined;
    } catch {
      // No bridge (a harness page): nothing to subscribe to.
      return undefined;
    }
  }, [markActive, refreshHarnesses]);

  const value = useMemo(
    () => ({
      status,
      ensuring,
      switching,
      retry,
      harnesses,
      harness,
      activeAgentId,
      useHarness,
      switchHarness,
      refreshHarnesses,
    }),
    [
      status,
      ensuring,
      switching,
      retry,
      harnesses,
      harness,
      activeAgentId,
      useHarness,
      switchHarness,
      refreshHarnesses,
    ],
  );

  return <CompanionContext.Provider value={value}>{children}</CompanionContext.Provider>;
}

export function useCompanion(): CompanionContextValue {
  const ctx = useContext(CompanionContext);
  if (!ctx) {
    throw new Error("useCompanion must be used within CompanionProvider");
  }
  return ctx;
}

/**
 * The same context, for a component that can render without it.
 *
 * The chat dock is mounted by the app inside the provider AND by the e2e
 * harness pages directly, with only the IPC bridge stubbed. The dock's own job
 * does not depend on knowing which companion is up, so it reads the context
 * this way and the picker simply does not render on a page that has no
 * provider.
 */
export function useOptionalCompanion(): CompanionContextValue | null {
  return useContext(CompanionContext);
}
