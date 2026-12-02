import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  formatLocalIsoDate,
  periodTodayLocalIso,
} from "@lifequest/vault-core/pure";
import {
  automationContextFor,
  renderAutomationPrompt,
  type AutomationRecord,
} from "@/lib/automations";
import { asHeld, sameNote } from "@/lib/note-body";
import { api } from "@/lib/ipc";
import { weekdayOf } from "@/lib/journal-date";
import { useChatDock } from "@/state/ChatDockProvider";
import { useAutomations } from "@/state/useAutomations";

/** How long a day waits after the last keystroke before it is written. */
const AUTOSAVE_DELAY_MS = 700;

/**
 * The app's own signal that a day's file was just written by a surface.
 *
 * Two surfaces can hold the same day at once — the journal page and the focus
 * sheet the shelf opens over it — and they write one file. Without this the page
 * behind the paper would keep the body it loaded before the sheet wrote, so
 * closing the paper would hand back an editor that disagreed with the file
 * under it. Each surface says when *its* write landed, and the others (which
 * have no unsaved prose of their own) take the written body back.
 */
const DAILY_NOTE_WRITTEN_EVENT = "lifequest:daily-note-written";

/** A token per mounted draft, so a write can name the surface it came from. */
let draftInstances = 0;

/**
 * What a write came to.
 *
 * `refused` and `failed` are not the same thing, and the difference is whether
 * the operator may walk away from the day. The vault refusing a body is an
 * *answer* — it will never store this one, and the day's file is untouched — so
 * there is nothing left on screen worth holding the operator for. A write that
 * failed is not an answer: nobody knows what is on disk, so the day is held.
 */
export type WriteOutcome = "saved" | "refused" | "failed";

/**
 * One day of the journal, as state a surface can write.
 *
 * The Daily Journal is one note for one local date, and the studio shows it on
 * two surfaces: the page inside Documents (with its pager, its earlier notes and
 * its focus-mode key) and the focus sheet the bottom shelf opens over whatever
 * page the operator was reading. They are two views of one file, not two notes,
 * so the file's own terms live here once: the day is the date, the draft is the
 * file's body, there is no save control, and a load overwrites the draft while a
 * write takes the file's own normalized body back.
 *
 * The autosave is the contract every surface inherits: the day is written a beat
 * after the operator stops typing, when a surface hands the day back, and on
 * Ctrl/Cmd+S. A body the vault refuses stays pending but is not retried by
 * itself; a write that fails keeps the draft, because nobody knows what reached
 * the disk.
 *
 * The surface supplies the page around the note — history, pager, the paper —
 * and this supplies the day that page is about.
 */
export type DailyNoteDraft = {
  /** The day the draft belongs to, as a local ISO date. */
  date: string;
  /** The day as the studio prints it ("6 November 2026"). */
  label: string;
  /** The day's weekday ("Thursday"), or null for a date that is not one. */
  weekday: string | null;
  /** The body in the editor. */
  draft: string;
  /** The box's change: records the draft and schedules the write. */
  onChange: (next: string) => void;
  /** The line under the box: Saving…, Saved, Not saved, or none yet. */
  status: string;
  /** The vault's or the bridge's own words, when something went wrong. */
  error: string | null;
  /** A day is being read; the box must not open over it empty. */
  loading: boolean;
  /** The day on screen is the day this draft holds — the surface may paint. */
  loaded: boolean;
  /** Whether the day has a file. */
  exists: boolean;
  /** A write is in the air. */
  saving: boolean;
  /** The draft differs from the file it belongs to. */
  dirty: boolean;
  /** Write whatever is pending. Resolves with what the write came to. */
  flush: () => Promise<WriteOutcome>;
  /** Move to another day, writing the one being left first. */
  goToDay: (target: string) => Promise<void>;
  /** The manual automations hosted on the day. */
  manualAutomations: AutomationRecord[];
  /** Whether the day's acts may be pressed right now. */
  canRunAutomation: boolean;
  /** The act whose chat is being opened, if any. */
  runningId: string | null;
  /** Run one of the day's acts on the note the vault holds. */
  runAutomation: (automation: AutomationRecord) => Promise<void>;
};

export function useDailyNoteDraft(
  {
    initialDate,
    onSaved,
  }: {
    /** The day to land on; today when the surface does not name one. */
    initialDate?: string;
    /** Called after every write that lands — the page's journal index reloads. */
    onSaved?: () => void | Promise<void>;
  } = {},
): DailyNoteDraft {
  const chatDock = useChatDock();
  const { automations } = useAutomations();
  /** Which mounted surface this is, for the written-day signal below. */
  const instance = useRef(0);
  if (instance.current === 0) instance.current = ++draftInstances;
  const today = periodTodayLocalIso();
  const [date, setDate] = useState(() => initialDate ?? today);
  const [draft, setDraft] = useState("");
  const [savedBody, setSavedBody] = useState("");
  const [exists, setExists] = useState(false);
  const [loading, setLoading] = useState(true);
  /** The day whose body is in `draft`; null while a day is still on its way in. */
  const [loadedDate, setLoadedDate] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  /** The manual automation whose chat is being opened. */
  const [runningId, setRunningId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** The last body the vault refused, so the surface stops asking by itself. */
  const [refused, setRefused] = useState<{ date: string; body: string } | null>(
    null,
  );

  // A load for a day the operator has already left must not land in the editor.
  const loadToken = useRef(0);
  // Writes go through here one at a time, in the order the surface asked for
  // them, so a day is never read before the write that belongs to it has landed.
  const queue = useRef<Promise<void>>(Promise.resolve());
  // The newest draft that still has to reach the vault, tagged with its day.
  // Held in a ref rather than in state because a blur or an unmount flushes it
  // outside any render.
  const unsaved = useRef<{ date: string; body: string } | null>(null);

  const loadDay = useCallback(async (target: string) => {
    const token = ++loadToken.current;
    setLoading(true);
    setError(null);
    try {
      const result = await api().dailyNoteGet(target);
      if (token !== loadToken.current) return;
      if (result.ok) {
        const body = asHeld(result.value.bodyMarkdown);
        setDraft(body);
        setSavedBody(body);
        setExists(true);
      } else if (/not found/i.test(result.error)) {
        setDraft("");
        setSavedBody("");
        setExists(false);
      } else {
        setError(result.error);
      }
      setLoadedDate(target);
    } catch (err) {
      if (token !== loadToken.current) return;
      setError(err instanceof Error ? err.message : String(err));
      setLoadedDate(target);
    } finally {
      if (token === loadToken.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDay(date);
  }, [date, loadDay]);

  /**
   * Write one day. Answers `saved` when the vault holds the body, `refused` when
   * the vault declined it, and `failed` when the write did not complete — the
   * caller decides whether it may move on.
   */
  const writeDay = useCallback(
    async (target: string, body: string): Promise<WriteOutcome> => {
      const run = async (): Promise<WriteOutcome> => {
        setSaving(true);
        try {
          const result = await api().dailyNoteWrite(target, body);
          if (!result.ok) {
            setError(result.error);
            setRefused({ date: target, body });
            return "refused";
          }
          setError(null);
          setRefused(null);
          setExists(true);
          // The file is the truth, and the box takes the body the vault actually
          // holds back only when the two really are different notes. They are the
          // same one after every ordinary write — the vault trims what `asHeld`
          // has already dropped — and handing that answer back to the box is not a
          // no-op: the box re-cuts a body it did not emit, so the paragraph under
          // the caret re-renders as prose, the writing line closes, and the caret
          // goes with it, mid-sentence, because the operator paused to think.
          const written = asHeld(result.value.bodyMarkdown);
          setSavedBody(written);
          setDraft((current) => {
            // A draft the operator has typed on since is theirs, not this write's
            // to overwrite — this write never saw those keystrokes.
            if (!sameNote(current, body)) return current;
            return sameNote(current, written) ? current : written;
          });
          await onSaved?.();
          window.dispatchEvent(
            new CustomEvent(DAILY_NOTE_WRITTEN_EVENT, {
              detail: { date: target, from: instance.current },
            }),
          );
          return "saved";
        } catch (err) {
          setError(err instanceof Error ? err.message : String(err));
          setRefused({ date: target, body });
          return "failed";
        } finally {
          setSaving(false);
        }
      };
      const next = queue.current.then(run, run);
      queue.current = next.then(
        () => undefined,
        () => undefined,
      );
      return next;
    },
    [onSaved],
  );

  /**
   * Write whatever is pending right now. The debounce, the blur, Ctrl+S and a day
   * change all land here, and a body the vault refused stays pending so the
   * operator can ask again rather than lose it.
   */
  const flush = useCallback(async (): Promise<WriteOutcome> => {
    // Whatever was asked for before is settled first, so this day's file is not
    // read while a write to it is still in the air.
    await queue.current;
    const job = unsaved.current;
    if (!job) return "saved";
    unsaved.current = null;
    const outcome = await writeDay(job.date, job.body);
    if (outcome !== "saved") unsaved.current = job;
    return outcome;
  }, [writeDay]);

  const onChange = useCallback(
    (next: string) => {
      setDraft(next);
      setError(null);
      // Recorded here rather than in the effect below, so a blur that beats the
      // next paint still finds the draft it has to save. The draft and the file
      // are compared as notes rather than as strings: a keystroke the vault will
      // trim out of the file — the space after a word — is not a change to it.
      unsaved.current =
        loadedDate === date && !sameNote(next, savedBody)
          ? { date, body: next }
          : null;
    },
    [date, loadedDate, savedBody],
  );

  /**
   * The autosave itself: the day is written a beat after the operator stops
   * typing. A body the vault has already refused is left pending but not
   * rescheduled — the surface does not hammer the vault with an answer it has.
   */
  useEffect(() => {
    // Only the day whose body is on screen is written. While another day is
    // loading, `draft` still holds the day before it.
    if (loadedDate !== date) return;
    // Read as notes, so the whitespace the vault trims at the end of a body is
    // not a difference the surface owes it back: a draft that differs from the
    // file only there would otherwise be written again on every pause.
    if (sameNote(draft, savedBody)) {
      unsaved.current = null;
      return;
    }
    unsaved.current = { date, body: draft };
    if (refused && refused.date === date && refused.body === draft) return;
    if (saving) return;
    const timer = window.setTimeout(() => {
      void flush();
    }, AUTOSAVE_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [date, draft, savedBody, loadedDate, refused, saving, flush]);

  // The surface itself can go away with a draft still pending: a closed sheet,
  // a page walk or a closed window is the exit that cannot wait on the debounce.
  useEffect(() => () => void flush(), [flush]);

  /**
   * Another surface wrote this same day: take the body the file now holds.
   *
   * Only when this surface has nothing unsaved of its own — prose the operator
   * is typing here is never replaced by a body written elsewhere — and only
   * while the day is the one on screen. The read is silent: it must not flip the
   * page into its loading state or re-mount an editor the operator is looking
   * at.
   */
  useEffect(() => {
    const onWritten = (event: Event) => {
      const detail = (
        event as CustomEvent<{ date?: string; from?: number } | undefined>
      ).detail;
      if (!detail || detail.date !== date || detail.from === instance.current) {
        return;
      }
      if (!sameNote(draft, savedBody)) return;
      const before = draft;
      void (async () => {
        try {
          const result = await api().dailyNoteGet(date);
          if (!result.ok) return;
          const body = asHeld(result.value.bodyMarkdown);
          setSavedBody(body);
          setDraft((current) => (sameNote(current, before) ? body : current));
          setExists(true);
        } catch {
          // A refresh that cannot read leaves the draft exactly as it was.
        }
      })();
    };
    window.addEventListener(DAILY_NOTE_WRITTEN_EVENT, onWritten);
    return () => window.removeEventListener(DAILY_NOTE_WRITTEN_EVENT, onWritten);
  }, [date, draft, savedBody]);

  const goToDay = useCallback(
    async (target: string) => {
      if (target === date) return;
      // The day being left is written first, so prose never lands on another
      // date. A refusal does not hold the operator here — the vault has answered,
      // and the day's file is what it was — but a write that *failed* does: the
      // one thing an autosave must never do is drop a draft nobody can vouch for.
      if ((await flush()) === "failed") return;
      setDate(target);
    },
    [date, flush],
  );

  // Ctrl/Cmd+S writes the day, as it does in every other editor in the studio.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        void flush();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [flush]);

  // Dirty as notes, not as strings: the status line and the autosave both hang
  // off this, and the vault's own trim — a space typed between two words, not yet
  // a change to the file — must not keep the day "Saving…" after it has been
  // saved.
  const dirty = !sameNote(draft, savedBody);
  const label = formatLocalIsoDate(date);
  const heldBack = refused !== null && refused.date === date && refused.body === draft;
  const status = saving
    ? "Saving…"
    : dirty
      ? heldBack
        ? "Not saved"
        : "Saving…"
      : exists
        ? "Saved"
        : "No note for this day yet";

  /** The manual automations this day owns a button for. */
  const manualAutomations = useMemo(
    () =>
      (automations ?? []).filter(
        (automation) =>
          automation.enabled &&
          automation.trigger.type === "manual" &&
          automation.host === "daily-note",
      ),
    [automations],
  );

  /**
   * Run one of the day's automations.
   *
   * The note is written first: the chat's context is the note the vault holds,
   * not a draft the operator may never save. A write that failed or was refused
   * stops the run — the agent should never be asked to break down prose nobody
   * can vouch for. The chat is new every time: the automation is a fresh read of
   * the day, not a thread the operator has to keep clear.
   */
  const runAutomation = useCallback(
    async (automation: AutomationRecord) => {
      if (runningId) return;
      setRunningId(automation.id);
      setError(null);
      try {
        if ((await flush()) !== "saved") return;
        const read = await api().dailyNoteGet(date);
        const body = asHeld(read.ok ? read.value.bodyMarkdown : draft);
        if (!body.trim()) {
          setError("Write something in the note before running an automation.");
          return;
        }
        const created = await api().companionSessionCreate(
          `${automation.name} · ${label}`,
        );
        if (!created.ok) {
          setError(created.error);
          return;
        }
        chatDock.requestSession({
          id: created.value.id,
          kickoff: renderAutomationPrompt(automation.prompt, {
            date,
            dateLabel: label,
          }),
          automationContext: automationContextFor(automation, {
            date,
            dateLabel: label,
            body,
          }),
          // The row Hermes just made: the dock names the new chat's tab and
          // lists it in Chats from its first paint, rather than waiting for the
          // next session-list read and showing "Chat" until then.
          session: created.value,
          icon: "automation",
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setRunningId(null);
      }
    },
    [chatDock, date, draft, flush, label, runningId],
  );

  const canRunAutomation =
    !loading && loadedDate === date && runningId === null && draft.trim().length > 0;

  return {
    date,
    label,
    weekday: weekdayOf(date),
    draft,
    onChange,
    status,
    error,
    loading,
    loaded: !loading && loadedDate === date,
    exists,
    saving,
    dirty,
    flush,
    goToDay,
    manualAutomations,
    canRunAutomation,
    runningId,
    runAutomation,
  };
}
