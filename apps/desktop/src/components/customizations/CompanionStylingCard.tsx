import { useState } from "react";
import { ArrowRight, Sparkles } from "lucide-react";
import { api } from "@/lib/ipc";
import { useChatDock } from "@/state/ChatDockProvider";

const STARTER_PROMPTS = [
  "Design a crisp, high-contrast theme for my Finance area with sharp corners",
  "Move the chat dock to the left and give me a narrow floating sidebar",
  "Add a subtle starfield atmosphere with translucent sidebars",
  "Create a custom palette around a warm sage accent that passes contrast",
] as const;

/**
 * Agent-first co-design card: hands a styling brief straight into the companion
 * composer beside the page (draft, never auto-sent) so deep customization stays
 * conversational instead of buried under dozens of sliders.
 */
export function CompanionStylingCard() {
  const chatDock = useChatDock();
  const [busyPrompt, setBusyPrompt] = useState<string | null>(null);

  async function onPickPrompt(prompt: string) {
    setBusyPrompt(prompt);
    try {
      const created = await api().companionSessionCreate("Studio appearance");
      if (created.ok) {
        chatDock.requestSession({
          id: created.value.id,
          draft: prompt,
          session: created.value,
        });
      } else {
        chatDock.setOpen(true);
      }
    } catch {
      chatDock.setOpen(true);
    } finally {
      setBusyPrompt(null);
    }
  }

  return (
    <section
      className="studio-panel companion-styling-card"
      aria-labelledby="customizations-companion-heading"
      data-testid="customizations-companion-card"
    >
      <div className="studio-panel__head">
        <h2 id="customizations-companion-heading">
          <Sparkles size={14} aria-hidden className="companion-styling-card__icon" />
          Customize deeper with your companion
        </h2>
      </div>
      <p className="customizations-page__section-intro">
        Skip fine-tuning dozens of hex values or widget JSON — describe the
        layout, palette, wallpaper, or motion you want. Every companion draft
        previews live for 10 seconds before you keep it.
      </p>
      <div className="companion-styling-card__grid">
        {STARTER_PROMPTS.map((prompt) => (
          <button
            key={prompt}
            type="button"
            className="companion-styling-card__prompt"
            disabled={busyPrompt !== null}
            onClick={() => void onPickPrompt(prompt)}
          >
            <span>&ldquo;{prompt}&rdquo;</span>
            <ArrowRight size={13} aria-hidden className="companion-styling-card__arrow" />
          </button>
        ))}
      </div>
    </section>
  );
}
