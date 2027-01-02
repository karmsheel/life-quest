/**
 * The two surfaces Cloudroom's phone treats as the product: the live work,
 * and the conversation. Capture stays on Home. Neither screen posts money.
 */
import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { PhoneChatMessage, PhoneStudioSnapshot } from "@lifequest/vault-core/phone";
import { NotPaired, PhoneHttpError, phoneApi } from "./api";
import {
  cacheChat,
  cacheChatGet,
  cacheStudio,
  cacheStudioGet,
  chatAll,
  chatDelete,
  chatPut,
  type ChatOutboxItem,
} from "./db";

const COLUMN_LABEL: Record<string, string> = {
  today: "Today",
  "in-progress": "In progress",
  "this-week": "This week",
  "next-30-days": "Next 30 days",
  backlog: "Backlog",
};

function ageOf(iso: string): string {
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return "unknown";
  const minutes = Math.max(0, Math.round((Date.now() - at) / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} h ago`;
  return new Date(at).toLocaleDateString();
}

export function StudioScreen({ onUnpaired }: { onUnpaired: () => void }) {
  const [snapshot, setSnapshot] = useState<PhoneStudioSnapshot | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Decisions whose full body the operator has opened. Approve waits for this
  // on any decision whose body does not fit in the row, so a tap cannot write
  // content that was never on the screen.
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());

  const load = useCallback(async () => {
    try {
      const next = await phoneApi.studio();
      setSnapshot(next);
      setError(null);
      await cacheStudio(next);
    } catch (caught) {
      if (caught instanceof NotPaired) {
        onUnpaired();
        return;
      }
      const cached = await cacheStudioGet();
      if (cached) setSnapshot(cached);
      setError(
        caught instanceof PhoneHttpError
          ? caught.message
          : "Waiting for your studio",
      );
    }
  }, [onUnpaired]);

  useEffect(() => {
    void (async () => {
      const cached = await cacheStudioGet();
      if (cached) setSnapshot(cached);
      await load();
    })();
  }, [load]);

  async function answer(id: string, resolution: "approved" | "rejected") {
    setBusyId(id);
    setError(null);
    try {
      await phoneApi.answerDecision(id, resolution);
      await load();
    } catch (caught) {
      if (caught instanceof NotPaired) {
        onUnpaired();
        return;
      }
      setError(caught instanceof Error ? caught.message : "Could not answer");
    } finally {
      setBusyId(null);
    }
  }

  const empty =
    snapshot &&
    snapshot.decisions.length === 0 &&
    snapshot.tasks.length === 0 &&
    snapshot.goals.length === 0 &&
    snapshot.projects.length === 0;

  return (
    <div className="stack" data-testid="phone-studio">
      <section className="card">
        <p className="label">Studio</p>
        <p className="hint">
          {snapshot
            ? `Read ${new Date(snapshot.readAt).toLocaleString()} · ${ageOf(snapshot.readAt)}. The same vault as the desktop.`
            : "Reading the studio…"}
        </p>
        {snapshot?.unavailable ? <p className="warning">{snapshot.unavailable}</p> : null}
        {error ? <p className="warning">{error}</p> : null}
      </section>

      <section className="card">
        <p className="label">Decisions</p>
        {snapshot && snapshot.decisions.length === 0 ? (
          <p className="hint">Nothing waiting on you.</p>
        ) : (
          snapshot?.decisions.map((row) => {
            // A cached snapshot written before bodies existed has none.
            const body = row.body ?? row.excerpt ?? "";
            const truncated = row.bodyTruncated === true;
            const needsReading = truncated || body.length > 240;
            const read = opened.has(row.id);
            return (
              <article className="row" key={row.id}>
                <p className="row__title">{row.title}</p>
                {!needsReading && row.excerpt ? <p className="hint">{row.excerpt}</p> : null}
                {truncated ? (
                  <p className="warning">
                    Too long to show on a phone. Answer this one in the studio.
                  </p>
                ) : needsReading ? (
                  <details
                    className="row__details"
                    onToggle={(event) => {
                      const open = event.currentTarget.open;
                      setOpened((previous) => {
                        const next = new Set(previous);
                        if (open) next.add(row.id);
                        else next.delete(row.id);
                        return next;
                      });
                    }}
                  >
                    <summary>Read the full decision</summary>
                    <p className="row__body">{body}</p>
                  </details>
                ) : null}
                <div className="row__actions">
                  <button
                    className="button"
                    type="button"
                    disabled={busyId === row.id || truncated || (needsReading && !read)}
                    onClick={() => void answer(row.id, "approved")}
                  >
                    Approve
                  </button>
                  <button
                    className="button button--quiet"
                    type="button"
                    disabled={busyId === row.id}
                    onClick={() => void answer(row.id, "rejected")}
                  >
                    Reject
                  </button>
                </div>
              </article>
            );
          })
        )}
      </section>

      <section className="card">
        <p className="label">Tasks</p>
        {snapshot && snapshot.tasks.length === 0 ? (
          <p className="hint">No open tasks.</p>
        ) : (
          snapshot?.tasks.map((task) => {
            const cues = [
              COLUMN_LABEL[task.column] ?? task.column,
              task.priority === "high"
                ? "High"
                : task.priority === "low"
                  ? "Low"
                  : null,
              task.dueLabel ?? null,
              task.recentMentions && task.recentMentions >= 2
                ? `${task.recentMentions}×`
                : null,
            ].filter(Boolean);
            return (
              <article className="row" key={task.id}>
                <p className="row__title">{task.title}</p>
                <p className="hint">{cues.join(" · ")}</p>
              </article>
            );
          })
        )}
      </section>

      <section className="card">
        <p className="label">Goals</p>
        {snapshot && snapshot.goals.length === 0 ? (
          <p className="hint">No open goals.</p>
        ) : (
          snapshot?.goals.map((goal) => (
            <article className="row" key={goal.id}>
              <p className="row__title">{goal.name}</p>
            </article>
          ))
        )}
      </section>

      <section className="card">
        <p className="label">Projects</p>
        {snapshot && snapshot.projects.length === 0 ? (
          <p className="hint">No open projects.</p>
        ) : (
          snapshot?.projects.map((project) => (
            <article className="row" key={project.id}>
              <p className="row__title">{project.title}</p>
              <p className="hint">
                {project.status}
                {project.nextAction ? ` · ${project.nextAction}` : ""}
              </p>
            </article>
          ))
        )}
      </section>

      {empty ? (
        <p className="hint">Nothing in the live work yet. Capture still lives on Home.</p>
      ) : null}
    </div>
  );
}

export function ChatScreen({ onUnpaired }: { onUnpaired: () => void }) {
  const [messages, setMessages] = useState<PhoneChatMessage[]>([]);
  const [outbox, setOutbox] = useState<ChatOutboxItem[]>([]);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setOutbox(await chatAll());
    try {
      const history = await phoneApi.chatHistory();
      setMessages(history.messages);
      setError(null);
      await cacheChat(history.messages);
    } catch (caught) {
      if (caught instanceof NotPaired) {
        onUnpaired();
        return;
      }
      const cached = await cacheChatGet();
      if (cached) setMessages(cached);
      if (!(caught instanceof PhoneHttpError) || caught.status >= 500) {
        setError(caught instanceof Error ? caught.message : "Waiting for your studio");
      }
    }
  }, [onUnpaired]);

  const flush = useCallback(async () => {
    const pending = (await chatAll()).filter((row) => row.state === "local");
    for (const item of pending) {
      try {
        const sent = await phoneApi.sendChat(item.clientId, item.text);
        await chatDelete(item.clientId);
        setMessages((prev) => [
          ...prev,
          { role: "user", text: item.text, at: item.createdAt },
          { role: "assistant", text: sent.reply, at: new Date().toISOString() },
        ]);
      } catch (caught) {
        if (caught instanceof NotPaired) {
          onUnpaired();
          return;
        }
        const message =
          caught instanceof PhoneHttpError
            ? caught.message
            : "Waiting for your studio";
        await chatPut({ ...item, lastError: message });
        break;
      }
    }
    await refresh();
  }, [onUnpaired, refresh]);

  useEffect(() => {
    void (async () => {
      const cached = await cacheChatGet();
      if (cached) setMessages(cached);
      setOutbox(await chatAll());
      await flush();
    })();
  }, [flush]);

  async function onSend(event: FormEvent) {
    event.preventDefault();
    const value = text.trim();
    if (!value || sending) return;
    setSending(true);
    setError(null);
    const item: ChatOutboxItem = {
      clientId: crypto.randomUUID(),
      text: value,
      createdAt: new Date().toISOString(),
      state: "local",
      lastError: null,
    };
    await chatPut(item);
    setText("");
    setOutbox(await chatAll());
    try {
      await flush();
    } finally {
      setSending(false);
    }
  }

  const pendingIds = new Set(outbox.map((item) => item.clientId));

  return (
    <div className="stack" data-testid="phone-chat">
      <section className="card chat">
        <p className="label">Companion</p>
        {messages.length === 0 && outbox.length === 0 ? (
          <p className="hint">
            Same companion as the studio. Money still posts only after you confirm a draft.
          </p>
        ) : null}
        {messages.map((message, index) => (
          <p
            className={`bubble bubble--${message.role}`}
            key={`${message.at ?? "m"}-${index}`}
          >
            {message.text}
          </p>
        ))}
        {outbox.map((item) => (
          <p className="bubble bubble--user" key={item.clientId}>
            {item.text}
            <span className="hint bubble__meta">
              {pendingIds.has(item.clientId)
                ? (item.lastError ?? "On this phone")
                : "Sent"}
            </span>
          </p>
        ))}
        {error ? <p className="warning">{error}</p> : null}
        {sending ? <p className="hint">The companion is working…</p> : null}
      </section>
      <form className="card" onSubmit={(event) => void onSend(event)}>
        <label className="label" htmlFor="chat">
          Message
        </label>
        <textarea
          id="chat"
          className="input"
          aria-label="Message the companion"
          placeholder="Ask the companion"
          rows={3}
          maxLength={4000}
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
        <button className="button" type="submit" disabled={sending || text.trim().length === 0}>
          {sending ? "Sending…" : "Send"}
        </button>
        <p className="hint">
          If the studio is quit, this stays on the phone and sends when it is back.
        </p>
      </form>
    </div>
  );
}
