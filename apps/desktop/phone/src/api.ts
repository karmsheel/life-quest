/**
 * The phone's only door.
 *
 * Relative URLs, same origin, `credentials: same-origin`: the device cookie is
 * `HttpOnly` and set by the door, so nothing here ever handles a token. A 401
 * is not an ordinary error — it means this phone is not paired any more, and
 * the app must say so rather than showing an empty queue.
 */
import type {
  PhoneChatMessage,
  PhoneState,
  PhoneStudioSnapshot,
} from "@lifequest/vault-core/phone";

export class NotPaired extends Error {
  constructor() {
    super("This phone is no longer paired");
    this.name = "NotPaired";
  }
}

/** A door response that is not a network failure. `code` is the JSON `error`. */
export class PhoneHttpError extends Error {
  readonly status: number;
  readonly code: string;
  readonly detail: Record<string, unknown>;

  constructor(status: number, code: string, message: string, detail: Record<string, unknown> = {}) {
    super(message);
    this.name = "PhoneHttpError";
    this.status = status;
    this.code = code;
    this.detail = detail;
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {
    Accept: "application/json",
    ...(init.body ? { "Content-Type": "application/json" } : {}),
    ...((init.headers as Record<string, string> | undefined) ?? {}),
  };
  const res = await fetch(`/api/phone${path}`, {
    credentials: "same-origin",
    ...init,
    headers,
  });
  if (res.status === 401) throw new NotPaired();
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as
      | (Record<string, unknown> & { error?: string; message?: string })
      | null;
    const code = typeof body?.error === "string" ? body.error : "request_failed";
    throw new PhoneHttpError(
      res.status,
      code,
      body?.message ?? body?.error ?? `Request failed (${res.status})`,
      body ?? {},
    );
  }
  return (await res.json()) as T;
}

export type Hello = {
  apiVersion: number;
  vaultName: string;
  serverTime: string;
};

export type QueueDraftInput = {
  clientId: string;
  text: string;
  captureDate: string;
  capturedAt: string;
};

export const phoneApi = {
  hello: () => request<Hello>("/hello"),

  state: () => request<PhoneState>("/state"),

  pair: (code: string, deviceName: string) =>
    request<{ deviceId: string; deviceName: string; vaultName: string }>("/pair", {
      method: "POST",
      body: JSON.stringify({ code, deviceName }),
    }),

  /** Queue a draft. No transaction is created by this call. */
  queueDraft: (input: QueueDraftInput) =>
    request<{ draft: { clientId: string; status: string } }>("/drafts", {
      method: "POST",
      body: JSON.stringify(input),
    }),

  withdraw: (clientId: string) =>
    request<{ draft: unknown }>(
      `/drafts/${encodeURIComponent(clientId)}/withdraw`,
      { method: "POST", body: "{}" },
    ),

  unpair: () => request<{ unpaired: true }>("/unpair", { method: "POST", body: "{}" }),

  studio: () => request<PhoneStudioSnapshot>("/studio"),

  chatHistory: () => request<{ messages: PhoneChatMessage[] }>("/chat"),

  sendChat: (clientId: string, text: string) =>
    request<{ reply: string }>("/chat", {
      method: "POST",
      body: JSON.stringify({ clientId, text }),
    }),

  answerDecision: (id: string, resolution: "approved" | "rejected") =>
    request<{ id: string; status: string }>(
      `/decisions/${encodeURIComponent(id)}/resolve`,
      { method: "POST", body: JSON.stringify({ resolution }) },
    ),
};
