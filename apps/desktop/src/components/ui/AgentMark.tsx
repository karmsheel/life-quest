import { useAgentAvatar, useHermesDefaultAvatar } from "@/lib/agent-avatars";
import { agentMark } from "@/lib/agent-icons";

/**
 * An agent's block mark: an operator-picked custom picture, the picture Hermes
 * Desktop already has for that profile, shipped artwork as an image, or a
 * black-and-white glyph drawn in the theme's ink.
 *
 * Both the switcher's blocks and the Settings roster draw through this, so the
 * answering agent wears the same mark wherever it is listed. The three picture
 * layers resolve in one order, and the order is the point: a LifeQuest choice is
 * the operator's, a Hermes Desktop picture is the profile's, the shipped artwork
 * is the product's — and the first one present wins, so a profile that already
 * has a face is never overridden by a generic glyph.
 *
 * An agent with no picture at all still gets a block: its initial, so a third
 * harness never arrives invisible — and so each named Hermes profile
 * (`hermes:coder`, `hermes:writer`) is distinguishable from the other before any
 * picture is pulled for it. The image carries `alt=""` because the block's
 * control already names the agent.
 */
export function AgentMark({
  id,
  name,
  className,
  initialClassName,
  fallbackAvatarUrl = null,
}: {
  id: string;
  name: string;
  className: string;
  initialClassName?: string;
  /**
   * A picture the caller already holds — a Hermes Desktop profile read out of a
   * scan that has not been written to the shared store yet. It ranks with the
   * shared store's picture and loses to a custom LifeQuest one.
   */
  fallbackAvatarUrl?: string | null;
}) {
  const customAvatar = useAgentAvatar(id);
  const hermesDefaultAvatar = useHermesDefaultAvatar(id);

  if (customAvatar) {
    return (
      <img
        className={className}
        src={customAvatar}
        alt=""
        draggable={false}
        data-agent-mark={id}
        data-custom-avatar="true"
      />
    );
  }

  const picture = fallbackAvatarUrl || hermesDefaultAvatar;
  if (picture) {
    return (
      <img
        className={className}
        src={picture}
        alt=""
        draggable={false}
        data-agent-mark={id}
        data-hermes-avatar="true"
      />
    );
  }

  const mark = agentMark(id);
  if (!mark) {
    return (
      <span className={initialClassName} aria-hidden>
        {name.trim().charAt(0).toUpperCase() || "?"}
      </span>
    );
  }
  if (mark.kind === "image") {
    return (
      <img
        className={className}
        src={mark.src}
        alt=""
        draggable={false}
        data-agent-mark={id}
      />
    );
  }
  return (
    <svg
      className={className}
      viewBox={mark.viewBox}
      focusable="false"
      aria-hidden="true"
      data-agent-mark={id}
    >
      {mark.paths.map((path) => (
        <path key={path} d={path} fill="currentColor" />
      ))}
    </svg>
  );
}
