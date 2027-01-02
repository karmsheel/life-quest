import { Sparkles } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { FocusModeOverlay } from "@/components/notes/FocusModeOverlay";
import { useSheetClose } from "@/components/shell/useSheetBackground";
import { useDailyNoteDraft } from "@/state/useDailyNoteDraft";
import { useVault } from "@/state/VaultProvider";

/**
 * The bottom shelf's Daily Journal, as a surface over the page you were on.
 *
 * The shelf is quick access: a row at the foot of the rail that the operator
 * presses from wherever they are, to write today and get on with what they were
 * doing. It must therefore never be a page — pressing it used to open the
 * journal's full page (the editor, the pager and the earlier notes inside
 * Documents) behind the paper, so closing the sheet left the operator somewhere
 * they never asked to go. The row keeps its own address, `/notes/focus`, but
 * the app treats that address as a sheet: the page underneath stays mounted and
 * static, exactly as it does behind Settings, and closing the paper returns to
 * it (see `useSheetBackground`).
 *
 * What the sheet is *is* focus mode — `FocusModeOverlay` is the same page of
 * paper the journal's own key opens — and what it writes is the same day through
 * the same draft (`useDailyNoteDraft`): one note, one file, one autosave. The
 * day it opens is today, because quick access is "write the day I am living",
 * not "browse the journal"; the full page is where earlier days live.
 */
export function QuickJournalSheet() {
  const { snapshot } = useVault();
  const closeSheet = useSheetClose();
  const navigate = useNavigate();
  const note = useDailyNoteDraft();

  if (!snapshot) return null;
  // The paper waits for the day to be in the box: a sheet opened over a day
  // still loading would read as an empty page and then rewrite itself under the
  // operator's hands, and the page behind it would flash a sheet that is about
  // to change shape.
  if (!note.loaded) return null;

  /**
   * Close the paper, then hand the day back to the page underneath.
   *
   * The day is written on the way out — the last keystroke may still be inside
   * the autosave debounce — and the route is left only after the write answers,
   * so the page that comes back reads the note the operator just wrote.
   */
  const close = () => {
    void note.flush().finally(closeSheet);
  };

  /**
   * Jump from the quick focus sheet to the full Daily Journal page (calendar,
   * recents, and archive) after flushing any pending keystrokes.
   */
  const openFullJournal = () => {
    void note.flush().finally(() => {
      navigate("/documents/daily-journal");
    });
  };

  /**
   * Press one of the day's acts: the paper leaves first, so the chat it opens is
   * visible in the dock behind (a chat started under the sheet would be waiting
   * where the operator cannot see it), and the act runs on the day the sheet was
   * writing.
   */
  const runFromSheet = (automation: Parameters<typeof note.runAutomation>[0]) => {
    void note.flush().finally(() => {
      closeSheet();
      void note.runAutomation(automation);
    });
  };

  return (
    <FocusModeOverlay
      date={note.date}
      dateLabel={note.label}
      weekday={note.weekday}
      value={note.draft}
      onChange={note.onChange}
      status={note.status}
      error={note.error}
      actions={note.manualAutomations.map((automation) => ({
        id: automation.id,
        label: automation.name,
        title:
          automation.description ||
          "Open a new chat with this note in context",
        disabled: !note.canRunAutomation,
        busy: note.runningId === automation.id,
        busyLabel: "Opening chat…",
        icon: <Sparkles size={14} aria-hidden />,
        onPress: () => runFromSheet(automation),
      }))}
      onOpenFullJournal={openFullJournal}
      onClose={close}
    />
  );
}
