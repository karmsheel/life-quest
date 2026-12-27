// The wire shapes the harness seam speaks.
//
// These are the app's own types, not a vendor's: `CompanionStatus` used to be
// defined by what Hermes could say, and a built-in companion has a different
// vocabulary. Everything the renderer reads is here so that adding a harness
// does not mean teaching the renderer a second dialect.
import { isSafeHermesProfileRef } from "../../shared/hermes-profile-ref.ts";
import type {
  ChatStreamEvent,
  CompanionInstructionsInput,
  CompanionModelCatalog,
  CompanionRuntimeOverride,
  HermesSession,
  TranscriptMessage,
  TurnAttachment,
} from "../companion-client.ts";

/** Which companion engine the studio is talking to. */
export type HarnessId = "hermes" | "pi";

/**
 * One choice in the agent switcher.
 *
 * `HarnessId` names the ENGINE and nothing else, which is all the transport and
 * the status bus need. A switcher row is a choice, and a vault may hold several
 * Hermes agents: `hermes:<profile>` names one of them, so two agents on the same
 * engine are two rows rather than one row with a hidden second identity. A bare
 * `hermes` is the vault's active agent, the shape every earlier caller used.
 */
export type AgentChoiceId = "pi" | "hermes" | `hermes:${string}`;

/** The engine behind a choice. */
export function engineOfChoice(id: AgentChoiceId): HarnessId {
  return id === "pi" ? "pi" : "hermes";
}

/** The Hermes profile a choice names, or null when it names none. */
export function profileOfChoice(id: AgentChoiceId): string | null {
  if (!id.startsWith("hermes:")) return null;
  const profile = id.slice("hermes:".length).trim();
  return profile === "" ? null : profile;
}

/** The choice that names one Hermes profile. */
export function choiceOfProfile(profile: string): AgentChoiceId {
  return `hermes:${profile}`;
}

/**
 * Narrow an untrusted agent choice (e.g. from IPC) into a valid `AgentChoiceId`.
 *
 * Accepts `"hermes"`, `"hermes:<localProfile>"`, and
 * `"hermes:remote:<connectionId>:<profile>"`. Any malformed, empty, or unsafe
 * value falls back to `"pi"`.
 */
export function asAgentChoice(id: unknown): AgentChoiceId {
  if (id === "hermes") return "hermes";
  if (typeof id === "string" && id.startsWith("hermes:")) {
    const profile = id.slice("hermes:".length).trim();
    if (isSafeHermesProfileRef(profile)) return `hermes:${profile}`;
  }
  return "pi";
}

/** A companion that is up and can take a turn. */
export type HarnessReady = {
  kind: "ready";
  /** Which harness answered — the renderer shows this, it never infers it. */
  harness: HarnessId;
  /**
   * One sentence for Settings and the setup screen. The renderer must never
   * format transport fields itself: a port and a profile path are Hermes facts,
   * and a built-in companion has neither.
   */
  detail: string;
  /** The pinned model is not in the catalog any more; every chat will fail. */
  modelWarning?: string;
  /**
   * An automatically chosen agent could not start and this one took over.
   *
   * It carries the failed agent's own sentence so the fallback is never silent:
   * the chat rail shows it with the way to reconnect, and the operator does not
   * have to switch agents to discover why the one they chose is not answering.
   */
  fallback?: { harness: HarnessId; message: string };
  // Hermes-only facts. Present only when `harness` is "hermes", because only a
  // profile-on-a-gateway has a port, a base url, or a child process.
  port?: number;
  baseUrl?: string;
  startedByLifeQuest?: boolean;
  profilePath?: string;
  cliPath?: string;
  childPid?: number | null;
};

/**
 * A companion that is not up, and why. The kinds are additive.
 *
 * `switching` is not a failure: the operator picked this companion and its
 * ensure is still in flight. It exists so a switch can answer the app at once
 * instead of holding the studio still until a gateway has restarted — a switch
 * that waited looked exactly like a reconnection.
 */
export type HarnessUnavailable =
  | { kind: "needs_install" }
  /** Built in, but no endpoint/model/key configured yet. */
  | { kind: "needs_setup"; message?: string }
  | { kind: "profile_error"; message: string; path?: string }
  | { kind: "port_busy"; port: number }
  | { kind: "gateway_exited"; detail: string }
  | { kind: "disconnected" }
  | { kind: "hermes_too_old"; version?: string }
  | { kind: "auth_error" }
  /** Chosen, not yet up: the ensure is running in the background. */
  | { kind: "switching"; harness: HarnessId };

export type HarnessStatus = HarnessReady | HarnessUnavailable;

/** The result shape every harness method uses; errors are sentences, not throws. */
export type HarnessResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: string };

/** The same shape for a method that returns nothing on success.
 *
 *  `settlesOnStream` is the chat turn's only extra: the transport guarantees its
 *  own terminal event before answering, so the renderer must not settle the turn
 *  from this reply (see `ChatStreamOutcome` in companion-client.ts). */
export type HarnessAck =
  | { ok: true; settlesOnStream?: boolean }
  | { ok: false; error: string };

/** One turn, as the harness receives it. */
export type ChatTurnRequest = {
  sessionId: string;
  input: string;
  instructionsContext: CompanionInstructionsInput;
  /** The composer's per-turn model and thinking pick, if any. */
  runtime?: CompanionRuntimeOverride | null;
  /**
   * A receipt already taken from the pending slot by main.
   *
   * The receipt is the one image the finance flow cites; it has its own
   * instruction wording and rides the turn as a picture.
   */
  attachment?: TurnAttachment | null;
  /**
   * The general attachments this turn carries, already resolved by main.
   *
   * A LIST, and not the receipt above: an attachment is anything the operator
   * attached for the agent to read, and there may be several. The receipt is
   * one of them when it is an image, but it arrives on its own argument and
   * keeps its own wording. Both ride the turn.
   */
  attachments?: TurnAttachment[] | null;
};

/** Rename, pin or archive one chat. */
export type SessionPatch = {
  title?: string;
  pinned?: boolean;
  archived?: boolean;
};

/**
 * What one harness can actually put in a turn's work log.
 *
 * The renderer reads this instead of branching on the harness id: a capability
 * that is false is OMITTED from the UI, never shown as an empty placeholder.
 * `reasoning` distinguishes streams of real thinking from the lossy preview the
 * Hermes session route exposes, because the row labels the two differently.
 */
export type HarnessTurnCapabilities = {
  toolRows: boolean;
  toolArgs: boolean;
  toolCallIds: boolean;
  /** Result text arrives during the turn, not only when it settles. */
  toolResultsLive: boolean;
  /** Result text can be recovered from the terminal snapshot / transcript. */
  toolResultsOnSettle: boolean;
  /** The harness measured each call; false means the app clock is the only one. */
  toolDurations: boolean;
  toolProgress: boolean;
  reasoning: "delta" | "preview" | "none";
  commentary: boolean;
  steps: boolean;
  usage: boolean;
  history: boolean;
  approvals: boolean;
  steering: boolean;
};

/** What a harness picker shows. */
export type HarnessSummary = {
  /**
   * The CHOICE this row stands for, not the engine: a vault with two Hermes
   * agents lists `hermes:<profile>` twice. The engine is derived
   * (`engineOfChoice`), which is what keeps `"hermes"` — the engine-level id
   * every earlier caller sends — still meaning "the vault's active agent".
   */
  id: AgentChoiceId;
  name: string;
  /** "Built in" or "External sidekick", for the picker's second line. */
  blurb: string;
  kind: "external" | "embedded";
  active: boolean;
  /** Which mark the switcher draws; unknown ids fall back to their initial. */
  icon: string;
  /**
   * The Hermes profile this row is, when it is one agent rather than an engine.
   * Absent before a vault exists, where the rows are the two engines themselves.
   */
  profile?: string;
  /** Present when this Hermes agent runs on a remote Hermes Desktop machine. */
  remote?: {
    connectionId: string;
    label: string;
    kind: "ssh" | "remote";
  };
  /**
   * The face Hermes Desktop gives this profile, as a small PNG `data:` URL.
   * Null or absent means the row draws its mark instead.
   */
  avatarDataUrl?: string | null;
  /** What the dock may render for this harness (see HarnessTurnCapabilities). */
  capabilities: HarnessTurnCapabilities;
};

// The dock's shapes are harness-neutral already; these aliases let the seam
// name them without forcing a rename through 2,500 lines of panel.
export type HarnessSession = HermesSession;
export type HarnessTranscriptMessage = TranscriptMessage;
export type HarnessModelCatalog = CompanionModelCatalog;
export type HarnessStreamEvent = ChatStreamEvent;
