import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  formatLocalIsoDate,
  formatLocalIsoDayMonth,
  isoWeekOf,
  periodTodayLocalIso,
  shiftLocalIsoDate,
  type IsoWeek,
} from "@lifequest/vault-core/pure";
import {
  ChevronLeft,
  ChevronRight,
  FileText,
  Focus,
  Folder,
  FolderOpen,
  Sparkles,
} from "lucide-react";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/Button";
import { LiveMarkdownEditor } from "@/components/documents/LiveMarkdownEditor";
import { WingEyebrow } from "@/components/shell/WingEyebrow";
import { DayPicker } from "@/components/notes/DayPicker";
import { FocusModeOverlay } from "@/components/notes/FocusModeOverlay";
import {
  automationContextFor,
  dailyNoteAutomationTestId,
  renderAutomationPrompt,
  type AutomationRecord,
} from "@/lib/automations";
import { asHeld, sameNote } from "@/lib/note-body";
import { api } from "@/lib/ipc";
import { useChatDock } from "@/state/ChatDockProvider";
import { useAutomations } from "@/state/useAutomations";
import { useVault } from "@/state/VaultProvider";
import type { DailyNoteIndexEntry } from "@lifequest/vault-core";

const WEEKDAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;

/** How long the page waits after the last keystroke before it writes the day. */
const AUTOSAVE_DELAY_MS = 700;

/**
 * What a write came to.
 *
 * `refused` and `failed` are not the same thing, and the difference is whether
 * the operator may walk away from the day. The vault refusing a body is an
 * *answer* — it will never store this one, and the day's file is untouched — so
 * there is nothing left on screen worth holding the operator for. A write that
 * failed is not an answer: nobody knows what is on disk, so the day is held.
 */
type WriteOutcome = "saved" | "refused" | "failed";

/**
 * The weekday of a local ISO date, or null when the string is not a date. */
function weekdayOf(date: string): string | null {
  const parsed = new Date(`${date}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return null;
  return WEEKDAYS[parsed.getDay()] ?? null;
}

/**
 * When a note was last written, for the strip's own column.
 *
 * The stamp is read at the moment the page asks for the journal, so a day's row
 * moves the instant its own write lands — which is what makes the column worth
 * having next to the date the note is *for*.
 */
function formatEditedAt(updatedAt: string | null): string {
  if (!updatedAt) return "—";
  const parsed = new Date(updatedAt);
  if (Number.isNaN(parsed.getTime())) return "—";
  return parsed.toLocaleString(undefined, {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** A week of earlier notes — its ISO week and the days it holds. */
type WeekGroup = IsoWeek & { entries: DailyNoteIndexEntry[] };

/**
 * The weekly toggle's label, e.g. `W36 (31 Aug - 6 Sep)`.
 *
 * The year is only appended when the week belongs to a different year from the
 * one the operator is living in: a journal read years later still names the week
 * it is actually in, while this year's weeks stay short enough to scan.
 */
function weekLabel(week: IsoWeek, currentYear: number): string {
  const year = week.year === currentYear ? "" : ` ${week.year}`;
  return `W${week.week} (${formatLocalIsoDayMonth(week.start)} - ${formatLocalIsoDayMonth(week.end)}${year})`;
}

/** The full range a weekly toggle covers, for the pointer's own tooltip. */
function weekTitle(week: IsoWeek): string {
  return `${formatLocalIsoDate(week.start)} – ${formatLocalIsoDate(week.end)}`;
}

/**
 * One note for the day.
 *
 * The date is the identity: the page edits exactly one markdown file,
 * `notes/daily/{date}.md`, and there is no "new note" control because a second
 * note for a day cannot exist. Today is the landing date; past days are open so
 * a day that got away can still be written, and the future is closed — a journal
 * is written, not scheduled, and a review must never read a day that has not
 * happened yet.
 *
 * There is no save control. The page writes the day on its own: shortly after the
 * operator stops typing, when the pointer leaves the box, and when the day is
 * left. Ctrl/Cmd+S is the same write, for the operator who asks anyway. So the
 * status line is the whole of the page's contract — "Saving…", then "Saved", or
 * the vault's own reason when it refuses.
 *
 * The vault is the source of truth, so a load overwrites the draft and a write
 * takes the file's own normalized body back — and *that* is only ever a different
 * note: the vault trims the whitespace at the end of a body, the box's own form
 * has already dropped it, and so the ordinary write answers with the note it was
 * sent. The page compares the two as notes rather than as strings for exactly that
 * reason: an autosave is not allowed to reach into the box while the operator is
 * paused mid-sentence, re-cut the paragraph under the caret, close the writing line
 * and take the caret with it (`sameNote`).
 *
 * A day with no note is an empty editor, not an error — and the page prints
 * nothing in it. An empty day is an invitation because the caret is already
 * there, not because the box is labelled; a blank paragraph is a blank line, and
 * a note with several of them is not a page of repeated instructions.
 *
 * Under the box — or beside it, once the page is wide enough — is the journal
 * itself: one row per day, newest first, each row the date the note is *for*,
 * that date's weekday, and the moment the note was last written. This week's rows
 * stay open; every earlier week folds under its own `W36 (31 Aug - 6 Sep)` toggle,
 * and the week holding the day on screen opens itself. A future-dated file is on
 * disk but is not offered — a note is written, not scheduled — and a file that
 * names no usable day is reported as unreadable where it sits, in the same three
 * columns, rather than as a link.
 *
 * The page centres its one column on the workspace, and the box opens at twice
 * the height of the studio's other note boxes: a day is written at length. The
 * pager wears the box's own edges — Prev day on its leading edge, Next day on its
 * trailing edge — and the date sits centred between them, the day first and
 * "(Today)" as its parenthetical.
 *
 * A page with room for both puts the strip at the page's edge away from the chat
 * dock — left when the dock is right, right when it is left — and the box at the
 * other, so the journal's weight answers the companion across the page and the
 * spread between them grows with the window. The header rides the box's column,
 * not the strip's: the title, the pager and the date all sit over the day being
 * written, while the strip keeps its own heading.
 *
 * Leaving a day is gated on that day's own write *completing*. A write that fails
 * keeps the operator on the day they were writing, with the draft intact, because
 * nobody knows what reached the disk; a body the vault refuses does not, because
 * that is an answer rather than a loss — the day's file is untouched and the
 * refusal is on screen.
 *
 * The note is written in one box: `LiveMarkdownEditor` renders the day as prose
 * and opens the paragraph under the caret as its own markdown. There is no
 * second pane to keep in step, because there is no second surface at all — the
 * draft this page holds is the note, on every keystroke.
 *
 * Focus mode is the page stepping back: the day in a narrow sheet over a blurred
 * page, the title centred above the box and nothing else on the surface. It edits
 * the same draft through the same box, so it is a way of looking at the day
 * rather than a second note — closing it lands back on the page with the prose
 * wherever the operator left it.
 *
 * The page has two addresses, and they are two ways into one day rather than two
 * pages. `initialFocus` is the shelf's own row: the rail's Daily Journal opens
 * the day straight in focus mode, with this page behind the paper, so the
 * operator who wants to write lands on the sheet and the one who closes it lands
 * on the journal. Closing the sheet on that address hands the operator the
 * journal's own page, because a focus route with the paper gone has nothing left
 * to show — the day belongs at `/documents/daily-journal`, inside Documents.
 */
export default function DailyNotePage({
  initialFocus = false,
}: {
  /**
   * Open the day in focus mode on arrival: the rail's Daily Journal row is the
   * day itself, and the sheet is how a day is written.
   */
  initialFocus?: boolean;
} = {}) {
  const { snapshot } = useVault();
  const chatDock = useChatDock();
  const { automations } = useAutomations();
  const today = periodTodayLocalIso();

  const [date, setDate] = useState(today);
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
  /** The last body the vault refused, so the page stops asking by itself. */
  const [refused, setRefused] = useState<{ date: string; body: string } | null>(null);
  const [history, setHistory] = useState<DailyNoteIndexEntry[]>([]);
  /** The earlier weeks whose days are on screen; every other week is folded. */
  const [openWeeks, setOpenWeeks] = useState<string[]>([]);
  /** Whether the day is being written in focus mode, over the page. */
  const [focusMode, setFocusMode] = useState(initialFocus);
  const navigate = useNavigate();

  /**
   * The focus address asks for the paper, and the page answers whenever it is
   * asked.
   *
   * `initialFocus` cannot be a mount-time fact alone: the journal's two
   * addresses render the same page, so walking from the full page to the focus
   * address reuses this component with a new prop rather than mounting it, and a
   * state seeded at mount would never hear the request. The prop is true only on
   * the focus address, and closing the sheet there leaves for the journal's own
   * address, so this can re-open the paper only when the operator has just asked
   * for it — never in a loop after a close.
   */
  useEffect(() => {
    if (initialFocus) setFocusMode(true);
  }, [initialFocus]);

  // A load for a day the operator has already left must not land in the editor.
  const loadToken = useRef(0);
  // Writes go through here one at a time, in the order the page asked for them,
  // so a day is never read before the write that belongs to it has landed.
  const queue = useRef<Promise<void>>(Promise.resolve());
  // The newest draft that still has to reach the vault, tagged with its day.
  // Held in a ref rather than in state because a blur or an unmount flushes it
  // outside any render.
  const unsaved = useRef<{ date: string; body: string } | null>(null);

  const loadHistory = useCallback(async () => {
    try {
      const result = await api().dailyNoteList();
      if (result.ok) setHistory(result.value);
    } catch {
      // The history strip is a convenience; the editor is the page.
    }
  }, []);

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

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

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
          await loadHistory();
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
    [loadHistory],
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

  const onDraftChange = useCallback(
    (next: string) => {
      setDraft(next);
      setError(null);
      // Recorded here rather than in the effect below, so a blur that beats the
      // next paint still finds the draft it has to save. The draft and the file
      // are compared as notes rather than as strings: a keystroke the vault will
      // trim out of the file — the space after a word — is not a change to it.
      unsaved.current =
        loadedDate === date && !sameNote(next, savedBody) ? { date, body: next } : null;
    },
    [date, loadedDate, savedBody],
  );

  /**
   * The autosave itself: the day is written a beat after the operator stops
   * typing. A body the vault has already refused is left pending but not
   * rescheduled — the page does not hammer the vault with an answer it has.
   */
  useEffect(() => {
    // Only the day whose body is on screen is written. While another day is
    // loading, `draft` still holds the day before it.
    if (loadedDate !== date) return;
    // Read as notes, so the whitespace the vault trims at the end of a body is
    // not a difference the page owes it back: a draft that differs from the file
    // only there would otherwise be written again on every pause.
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

  // The page itself can go away with a draft still pending: a closed window is
  // the one exit that is not gated on the write.
  useEffect(() => () => void flush(), [flush]);

  /**
   * Leave focus mode.
   *
   * The modal's box is the page's own draft, so closing it is not a save step —
   * but the last keystroke may still be inside the autosave debounce while the
   * surface that holds it is leaving, so the day is written on the way out, the
   * same way it is written when the pointer leaves the page's box.
   *
   * On the focus address (`initialFocus`) there is no page to land back on: the
   * day belongs to Documents, so the sheet is written out first and the journal's
   * own page is opened in its place. The write is awaited before the route moves,
   * so the page that arrives reads the day the operator just wrote rather than
   * the body that was on disk a moment before.
   */
  const closeFocusMode = useCallback(() => {
    setFocusMode(false);
    if (initialFocus) {
      void flush().finally(() =>
        navigate("/documents/daily-journal", { replace: true }),
      );
      return;
    }
    void flush();
  }, [flush, initialFocus, navigate]);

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

  // Dirty as notes, not as strings: the status line and the autosave both hang off
  // this, and the vault's own trim — a space typed between two words, not yet a
  // change to the file — must not keep the day "Saving…" after it has been saved.
  const dirty = !sameNote(draft, savedBody);
  const nextDate = useMemo(() => shiftLocalIsoDate(date, 1), [date]);
  const prevDate = useMemo(() => shiftLocalIsoDate(date, -1), [date]);
  const atToday = date >= today;
  const label = formatLocalIsoDate(date);
  const weekday = weekdayOf(date);
  const heldBack =
    refused !== null && refused.date === date && refused.body === draft;

  const status = saving
    ? "Saving…"
    : dirty
      ? heldBack
        ? "Not saved"
        : "Saving…"
      : exists
        ? "Saved"
        : "No note for this day yet";

  /** The manual automations this page owns a button for. */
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
  const onRunAutomation = useCallback(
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

  /**
   * Run one of the day's acts from the focus page.
   *
   * Focus mode is a sheet over the whole workspace, the dock included: a chat
   * opened from under the sheet would start behind the paper, where the
   * operator cannot see it. So the day's act leaves focus mode first — the page
   * and its dock are handed back — and the run proceeds on the same draft the
   * sheet was writing, for the same day.
   *
   * On the focus address that hand-back is a route change as well as a closed
   * sheet: the act is started on the day, the sheet's exit carries the operator
   * to the journal's own page, and the chat it opens is waiting in the dock when
   * the page arrives.
   */
  const runFocusAction = useCallback(
    (automation: AutomationRecord) => {
      closeFocusMode();
      void onRunAutomation(automation);
    },
    [closeFocusMode, onRunAutomation],
  );

  const canRunAutomation =
    !loading &&
    loadedDate === date &&
    runningId === null &&
    draft.trim().length > 0;

  // Focus mode writes the day the page is showing, so it waits for that day to
  // be in the box: opening a blank surface over a day still loading would look
  // like an empty page and then rewrite itself under the operator's hands.
  const canFocus = !loading && loadedDate === date;

  /**
   * The day's acts, as the focus page offers them.
   *
   * Focus mode is a page of paper, and a page of paper carries its own
   * controls at its foot rather than in a bar belonging to the window behind
   * it. So the same automations the page's title row offers are offered again
   * here — the same runs, on the same draft, against the same day. The page
   * keeps its own buttons: the two are two surfaces looking at one day, and
   * closing one must not take the other's control away. Pressing one of these
   * leaves the sheet, because the act's result is a chat in the dock behind it.
   */
  const focusActions = useMemo(
    () =>
      manualAutomations.map((automation) => ({
        id: automation.id,
        label: automation.name,
        title:
          automation.description ||
          "Open a new chat with this note in context",
        disabled: !canRunAutomation,
        busy: runningId === automation.id,
        busyLabel: "Opening chat…",
        icon: <Sparkles size={14} aria-hidden />,
        onPress: () => runFocusAction(automation),
      })),
    [canRunAutomation, manualAutomations, runFocusAction, runningId],
  );

  // The journal's own strip: days up to today, newest first. A file dated in the
  // future is on disk but is not offered — a note is written, not scheduled —
  // and a file that names no usable day is shown as unreadable, not as a link.
  const newestFirst = useMemo(
    () => history.filter((entry) => entry.date <= today).slice().reverse(),
    [history, today],
  );
  const todayHasNote = history.some((entry) => entry.date === today);

  // This week stays open: its days are what "Earlier notes" is for after today.
  // Every week before it folds under its own toggle, and a day that names no
  // real date has no week to sit in — it stays where it is, unreadable.
  const currentWeekStart = useMemo(() => isoWeekOf(today)?.start ?? today, [today]);
  const currentYear = Number(today.slice(0, 4));
  const weeks = useMemo(() => {
    const current: DailyNoteIndexEntry[] = [];
    const unreadable: DailyNoteIndexEntry[] = [];
    const grouped = new Map<string, WeekGroup>();
    for (const entry of newestFirst) {
      if (entry.error) {
        unreadable.push(entry);
        continue;
      }
      const week = isoWeekOf(entry.date);
      if (!week) {
        unreadable.push(entry);
        continue;
      }
      if (week.start === currentWeekStart) {
        current.push(entry);
        continue;
      }
      const found = grouped.get(week.start);
      if (found) found.entries.push(entry);
      else grouped.set(week.start, { ...week, entries: [entry] });
    }
    // A Map keeps insertion order, and `newestFirst` is already newest first, so
    // the weeks come out in the same order without a second sort.
    return { current, previous: [...grouped.values()], unreadable };
  }, [currentWeekStart, newestFirst]);

  // The index's own total: the notes it can actually open, which is what its
  // folder counts add up to. A file that names no usable day is reported, not
  // counted as a note.
  const noteCount =
    weeks.current.length +
    weeks.previous.reduce((total, week) => total + week.entries.length, 0);

  // Landing on a day outside this week opens the week that day belongs to, so
  // the day on screen is never folded away inside the list below it.
  const selectedWeekStart = useMemo(() => isoWeekOf(date)?.start ?? null, [date]);
  useEffect(() => {
    if (!selectedWeekStart || selectedWeekStart === currentWeekStart) return;
    setOpenWeeks((prev) =>
      prev.includes(selectedWeekStart) ? prev : [...prev, selectedWeekStart],
    );
  }, [currentWeekStart, selectedWeekStart]);

  const toggleWeek = useCallback((start: string) => {
    setOpenWeeks((prev) =>
      prev.includes(start) ? prev.filter((week) => week !== start) : [...prev, start],
    );
  }, []);

  /**
   * One day of the journal, as one file in the journal's folder tree.
   *
   * The three cells are the three the column header names — the day the note is
   * *for*, its weekday and when it was last written — and the file glyph in
   * front of the date is what makes the row read as a note rather than as a row
   * of a table: the folder glyphs above it name the weeks, and the two kinds of
   * row together read as the journal's own file tree.
   */
  const historyRow = (entry: DailyNoteIndexEntry) =>
    entry.error ? (
      <li
        key={entry.date}
        className="daily-note__history-row daily-note__history-unreadable"
        data-date={entry.date}
      >
        <span className="daily-note__history-date">
          <FileText
            size={11}
            className="daily-note__history-file"
            aria-hidden="true"
          />
          <span className="daily-note__history-date-text">{entry.date}</span>
        </span>
        <span className="daily-note__history-weekday">—</span>
        <span className="daily-note__history-edited">unreadable</span>
      </li>
    ) : (
      <li key={entry.date} className="daily-note__history-row" data-date={entry.date}>
        <button
          type="button"
          className="daily-note__history-day"
          aria-current={entry.date === date ? "true" : undefined}
          onClick={() => void goToDay(entry.date)}
        >
          <span className="daily-note__history-date">
            <FileText
              size={11}
              className="daily-note__history-file"
              aria-hidden="true"
            />
            <span className="daily-note__history-date-text">
              {formatLocalIsoDate(entry.date)}
              {entry.date === today ? " (Today)" : ""}
            </span>
          </span>
          <span className="daily-note__history-weekday">
            {weekdayOf(entry.date) ?? "—"}
          </span>
          <span className="daily-note__history-edited">
            {formatEditedAt(entry.updatedAt)}
          </span>
        </button>
      </li>
    );

  if (!snapshot) {
    return <p className="muted">No vault open.</p>;
  }

  return (
    <div className="daily-note">
      <div className="daily-note__layout">
        <header className="daily-note__header">
          {/* The title row: the page's name as a quiet label, and the day's
              chrome on the same line. The day's date is the page's one heading
              and rides below, centred over the prose it heads — a journal's page
              is headed by the day, not by the word "Daily Note", so the date
              takes the heading's size and the page's name steps down to a label.
              The keys here are the page's own and nothing else: the way back to
              today when off it, and focus mode. The day's verb — the automation
              that commits the note — belongs on the box's foot, under the prose it
              commits, not up here with the page's chrome. */}
          <div className="daily-note__title-row">
            {/* The page's name, in the shell's one grey eyebrow: the day below
                it is the page's heading, so the name is a label rather than a
                second title, and it wears the same rule and colour every other
                page's name wears. */}
            <WingEyebrow page="Daily Journal" />
            <div className="daily-note__actions">
              {/* The day's way back to today. It only exists on a day that is
                  not today, and it lives with the day's other acts rather than
                  down in the pager: the pager walks the journal a day at a time,
                  and this is a jump rather than a step. It is the leading end of
                  the cluster, so the acts read left to right as "back to today,
                  then on to the day". */}
              {date !== today ? (
                <Button
                  variant="outline"
                  className="daily-note__today"
                  data-testid="daily-note-today"
                  title="Go to today"
                  onClick={() => void goToDay(today)}
                >
                  Today
                </Button>
              ) : null}
              {/* Focus mode is the page's own key: it takes the day as it is and
                  writes it on its own. It is the trailing end of the page's
                  chrome, and it wears no frame — the icon is the whole control,
                  like the pager's steps and the calendar beside the day. */}
              <Button
                variant="ghost"
                className="daily-note__focus-mode"
                data-testid="daily-note-focus"
                aria-label="Focus mode"
                aria-haspopup="dialog"
                title="Focus mode — write the day on its own"
                onClick={() => setFocusMode(true)}
                disabled={!canFocus}
              >
                <Focus size={16} aria-hidden />
              </Button>
            </div>
          </div>
          {/* The day row: the journal's two steps, the day itself, and the
              calendar that jumps to another one. The arrows are keys rather
              than labelled buttons — the page has no words to spare in its
              chrome, and a day back or forward is the one thing the shapes say
              — and they carry no frame at all, so they read as the edge of the
              prose rather than as two more controls on it.

              Next day is drawn only when there is a day to go to: the future is
              closed, so on today its key would be a control with nothing behind
              it. It is not disabled and greyed — it is not there, and the row
              keeps its shape because the three tracks are declared. */}
          <div className="daily-note__pager">
            <Button
              variant="ghost"
              className="daily-note__pager-prev"
              data-testid="daily-note-prev"
              aria-label="Previous day"
              title="Previous day"
              onClick={() => {
                if (prevDate) void goToDay(prevDate);
              }}
              disabled={!prevDate}
            >
              <ChevronLeft size={20} aria-hidden />
            </Button>
            {/* The day is the page's heading — the one `h1` on the page — and the
                calendar beside it chooses another. The pair is centred over the
                prose as one block, so the key does not pull the date off the
                middle of the box. */}
            <div className="daily-note__day">
              <h1
                className="daily-note__date"
                data-testid="daily-note-day"
                data-date={date}
              >
                {weekday ? `${weekday}, ` : ""}
                {label}
                {date === today ? " (Today)" : ""}
              </h1>
              <DayPicker date={date} today={today} onSelect={(day) => void goToDay(day)} />
            </div>
            {atToday ? null : (
              <Button
                variant="ghost"
                className="daily-note__pager-next"
                data-testid="daily-note-next"
                aria-label="Next day"
                title="Next day"
                onClick={() => {
                  if (nextDate) void goToDay(nextDate);
                }}
                disabled={!nextDate}
              >
                <ChevronRight size={20} aria-hidden />
              </Button>
            )}
          </div>
        </header>

        {error ? (
          <p className="form-error" role="alert">
            {error}
          </p>
        ) : null}

        <div className="daily-note__workspace">
          {loading ? (
            <p className="muted daily-note__loading">Loading the day…</p>
          ) : (
            <div className="daily-note__compose">
              <div
                className="daily-note__editor"
                // The pointer leaving the box — for another pane, another app — is
                // the operator stepping away, so the day is written then rather than
                // at the end of the debounce. Moving between paragraphs stays inside.
                onBlur={(event) => {
                  if (event.currentTarget.contains(event.relatedTarget)) return;
                  void flush();
                }}
              >
                <LiveMarkdownEditor
                  testId="daily-note-editor"
                  value={draft}
                  onChange={onDraftChange}
                  slug={`daily-note-${date}`}
                  ariaLabel={`Daily note for ${label}`}
                  autoFocusEmpty
                />
              </div>

              {/* The box's foot: the autosave line on the leading edge, and the
                  day's own act on the trailing one — under the prose it commits,
                  where the day's verb belongs, rather than up beside the page's
                  name. */}
              <div className="daily-note__footer">
                <p
                  className="daily-note__status muted"
                  data-testid="daily-note-status"
                  role="status"
                >
                  {status}
                </p>
                {manualAutomations.length > 0 ? (
                  <div className="daily-note__automations">
                    {manualAutomations.map((automation) => (
                      <Button
                        key={automation.id}
                        variant="raised"
                        className="daily-note__analyze"
                        data-testid={dailyNoteAutomationTestId(automation.id)}
                        onClick={() => void onRunAutomation(automation)}
                        disabled={!canRunAutomation}
                        title={
                          automation.description ||
                          "Open a new chat with this note in context"
                        }
                      >
                        <Sparkles size={14} aria-hidden />
                        {runningId === automation.id
                          ? "Opening chat…"
                          : automation.name}
                      </Button>
                    ))}
                  </div>
                ) : null}
              </div>
            </div>
          )}

          {/* The journal index is one panel, not a loose table: a framed block
              on the page's edge whose header names it and whose rows are the
              journal's own file tree — a folder for every week, a file for every
              day. Encapsulating it is what makes it read as a navigation surface
              beside the day, rather than as a second paragraph of the page
              floating in the margin, and a folder tree is the one shape every
              operator already knows for "the days that came before this one". */}
          <section
            className="daily-note__history"
            aria-labelledby="daily-note-history-title"
          >
            <div className="daily-note__history-bar">
              <h2 id="daily-note-history-title">Earlier notes</h2>
              {noteCount > 0 ? (
                <span className="daily-note__history-total">
                  {noteCount} {noteCount === 1 ? "note" : "notes"}
                </span>
              ) : null}
            </div>
            {newestFirst.length === 0 ? (
              <p className="daily-note__history-empty muted">
                {todayHasNote
                  ? "Nothing yet."
                  : "No notes yet. Today's page is the first one."}
              </p>
            ) : (
              <>
                {/* The panel's one table header: the day written *about*, its
                    weekday, and when it was last written. It is decoration —
                    every row's own cells say the same thing — so it is hidden
                    from the reading order rather than announced twice. */}
                <div className="daily-note__history-head" aria-hidden="true">
                  <span>Date</span>
                  <span>Day</span>
                  <span>Last edited</span>
                </div>

                {/* This week is the open folder: its days are what "Earlier
                    notes" means right now, and folding them under a click would
                    hide the one week the operator is living in. It is drawn as a
                    folder with no toggle, so the tree still names the week. */}
                {weeks.current.length > 0 ? (
                  <div className="daily-note__history-group" data-group="current">
                    <div className="daily-note__history-folder">
                      <span
                        className="daily-note__week-caret"
                        aria-hidden="true"
                      />
                      <FolderOpen
                        size={12}
                        className="daily-note__history-folder-icon"
                        aria-hidden="true"
                      />
                      <span className="daily-note__history-folder-label">
                        This week
                      </span>
                      <span className="daily-note__history-folder-count">
                        {weeks.current.length}{" "}
                        {weeks.current.length === 1 ? "note" : "notes"}
                      </span>
                    </div>
                    <ul className="daily-note__history-list" data-week="current">
                      {weeks.current.map(historyRow)}
                    </ul>
                  </div>
                ) : null}

                {/* Every week before this one folds under its own folder. The
                    list is mounted only while the week is open, so a year of
                    folded weeks is a year of labels rather than a year of rows. */}
                {weeks.previous.map((week) => {
                  const open = openWeeks.includes(week.start);
                  const daysId = `daily-note-week-${week.start}-days`;
                  return (
                    <div
                      className="daily-note__week"
                      key={week.start}
                      data-week={week.start}
                    >
                      <button
                        type="button"
                        className="daily-note__week-toggle"
                        data-testid={`daily-note-week-${week.start}`}
                        aria-expanded={open}
                        aria-controls={open ? daysId : undefined}
                        title={weekTitle(week)}
                        onClick={() => toggleWeek(week.start)}
                      >
                        <span className="daily-note__week-caret" aria-hidden="true">
                          ›
                        </span>
                        {open ? (
                          <FolderOpen
                            size={12}
                            className="daily-note__history-folder-icon"
                            aria-hidden="true"
                          />
                        ) : (
                          <Folder
                            size={12}
                            className="daily-note__history-folder-icon"
                            aria-hidden="true"
                          />
                        )}
                        <span className="daily-note__week-label">
                          {weekLabel(week, currentYear)}
                        </span>
                        <span className="daily-note__week-count">
                          {week.entries.length}{" "}
                          {week.entries.length === 1 ? "note" : "notes"}
                        </span>
                      </button>
                      {open ? (
                        <ul className="daily-note__history-list" id={daysId}>
                          {week.entries.map(historyRow)}
                        </ul>
                      ) : null}
                    </div>
                  );
                })}

                {/* A file that names no usable day belongs to no week, so it is
                    reported where it sits rather than silently dropped. */}
                {weeks.unreadable.length > 0 ? (
                  <div className="daily-note__history-group" data-group="unreadable">
                    <div className="daily-note__history-folder">
                      <span
                        className="daily-note__week-caret"
                        aria-hidden="true"
                      />
                      <Folder
                        size={12}
                        className="daily-note__history-folder-icon"
                        aria-hidden="true"
                      />
                      <span className="daily-note__history-folder-label">
                        Unreadable files
                      </span>
                      <span className="daily-note__history-folder-count">
                        {weeks.unreadable.length}{" "}
                        {weeks.unreadable.length === 1 ? "file" : "files"}
                      </span>
                    </div>
                    <ul className="daily-note__history-list">
                      {weeks.unreadable.map(historyRow)}
                    </ul>
                  </div>
                ) : null}
              </>
            )}
          </section>
        </div>
      </div>
      {/* Focus mode is the same day in the same draft, without the page around
          it: a sheet over this one, so the page stays where it was behind the
          blurred scrim and closing hands it back untouched. Arriving on the
          focus address waits for the day to be in the box for the same reason the
          page's own key does: a paper opened over a day still loading would read
          as an empty page and then rewrite itself under the operator's hands. */}
      {focusMode && canFocus ? (
        <FocusModeOverlay
          date={date}
          dateLabel={label}
          weekday={weekday}
          value={draft}
          onChange={onDraftChange}
          status={status}
          error={error}
          actions={focusActions}
          onClose={closeFocusMode}
        />
      ) : null}
    </div>
  );
}
