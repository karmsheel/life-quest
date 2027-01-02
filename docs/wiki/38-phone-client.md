# Phone client

The phone client is served by your own studio on loopback `127.0.0.1:8647` —
both as a bundled installable web app (PWA) and over the versioned Phone Door v2
API for native mobile clients. It is the same vault from your phone: continuing
open companion chats, voice and Notebox capture and triage, the Today & this
week board, pending decisions, one pinned metric, and a transaction draft queue.
It is not a copy of the desktop. The transaction itself is still posted by the
companion, after you confirm it; the phone never posts money on its own. See
also [Wiki home](./index.md).

## Where it lives

- The desktop side is **Settings → Phone**: the access switch, **Keep running in
  tray**, the address your phone reaches, the pairing code and its QR, the
  paired-phone list, and the one pinned metric.
- The phone side is the address itself — for example
  `https://<your-machine>.<tailnet>.ts.net/phone/` — opened in the phone's browser
  and added to the Home Screen. There is no app store, no account and no
  LifeQuest-hosted service.
- The door is a loopback listener on `127.0.0.1:8647`, on your own machine. It is
  not an MCP door, not on your network, and not on the internet. You expose it
  through the tunnel you already trust (Tailscale is the tested one).
- The phone app is built with the desktop (`npm run build` also builds it) and
  shipped inside the app, so it never lags the studio it talks to.

## What it is for

The phone is how you keep working when you are away from the studio window. It
can queue a draft, read the live work, answer a pending decision, and talk to the
companion. It does not open the ledger, a document editor, or Blueprints, and it
does not hold a copy of the vault.

By default on Windows, closing the window quits the app, and the vault, MCP
doors, and companion go with it. Turn on **Keep running in tray** in **Settings
→ Phone** to hide the window to the system tray on close instead, keeping the
phone door (`127.0.0.1:8647`) reachable until you right-click the tray icon and
choose **Quit LifeQuest** (or press `Ctrl+Q`). When the studio really is quit,
nothing on the desktop receives a phone write until it opens again, so queued
drafts, chats, voice recordings, and Notebox captures stay on the phone and sync
when the door answers. A metric or a studio reading kept from an earlier visit
always says when it was read.

## How to use it

### Pair the phone

1. Open **Settings → Phone** and turn **Phone access** on.
2. Set the **Phone address** — the `https://…` address your phone will use. The
   app refuses a plain `http://` address: a phone app over http cannot install to
   the Home Screen and cannot cache its shell.
3. Expose the loopback door through your tunnel. With Tailscale:
   `tailscale serve --bg http://127.0.0.1:8647`. Never `tailscale funnel`, which
   publishes the door to the public internet.
4. Press **Pair a phone**. A one-time code appears with a QR and a five-minute
   countdown. Scan the QR with the phone's camera app (no in-app scanner, no
   camera permission), or open the page and type the code.
5. The phone pairs, and its name appears under **Paired phones** on the desktop.
   **Forget** revokes it; the phone is refused on its next call.

The code is single-use and lives only in the studio's memory. Ten wrong attempts
in five minutes lock pairing for five minutes. The vault stores a hash of each
phone's secret, never the secret itself, and the studio keeps its own record of
the pairing on this machine, so a copied vault does not carry a working
credential — a phone paired here is not a phone after the vault is carried to
another machine, and that vault's phones must pair again.

### Three tabs

The phone has **Home**, **Studio**, and **Chat**. Home is the capture surface.
Studio is the live work. Chat is the companion.

### Queue a draft

1. On **Home**, type what you spent, the way you would say it — `R85 Pick n Pay
   food` — and press **Queue**.
2. Nothing posts. The draft appears under **Waiting**, on this phone and in the
   studio's chat. If the studio is closed the phone says **Waiting for your
   studio**; the draft is safe on the phone and goes over when the studio returns.
3. In the studio's dock, the phone's queue shows above the message box. Its
   **Ask companion** control prefills a confirmation — it does not post.
4. Send it, from the desktop or from the phone's **Chat** tab. The companion
   posts the confirmed draft into **Manual captures** (`source: "phone"`,
   `recon_status: "unreconciled"`) — writing nothing to `finance:transactions`
   and filing no Decision — and reports the receipt; the phone shows **Posted**
   and clears the draft. A draft the companion took back shows **Taken back**.
   If the amount was missing (*what amount?*), the companion asks and the draft
   stays waiting until you answer. Once your bank statement is imported into
   **Transactions**, reconciliation links the capture one-to-one to its
   statement row.

You can take a draft back on the phone with **Withdraw** before the companion has
posted it.

### Pin the metric

1. On the desktop, choose one of **Net worth**, **Spent this month**, **Received
   this month**, or none, under **Pinned metric**.
2. **Home** shows that one number, the period it covers, and **as of … · read N
   min ago**. It cannot open the ledger, list accounts, or switch to a second
   number.

The pin belongs to the vault, not to a phone, so a second paired phone shows the
same figure. Two rules keep the number honest: a total is never summed across
currencies (with no exchange rate set, the phone shows a dash and says why), and
internal transfers are not spend.

### Read the live work

**Studio** shows pending decisions, open tasks, open goals, and open projects
from the same vault. A decision can be **Approve**d or **Reject**ed there. The
lists are titles and a short excerpt, not document bodies, ledger rows, or
database cells. The card says when the lists were read. If the studio is quit,
the phone shows the last reading and says it is waiting.

### Talk to the companion

**Chat** is the same companion as the studio. The phone does not hold a companion
token and does not open the companion's ports (`8642`, `8643`, `8646`). The
studio door sends the turn, records settled turns into the shared session
journal so desktop and mobile see the same transcript, and supports streaming
replies across any open studio chat. A message typed while the studio is quit
stays on the phone and sends when the door is back. Money still posts only after
you confirm a draft.

### Phone Door v2 (native mobile clients)

In addition to the bundled PWA (cookie + strict `Origin` pairing), the door
supports native mobile clients pairing with `Authorization: Bearer` tokens
stored in OS secure storage (still dual-checked against both the vault roster
and this machine's local pairing record). Native clients can:

- **Continue open chats** (`GET /api/phone/chats`, `GET /api/phone/chats/:id`,
  `POST /api/phone/chats/:id/messages` with SSE streaming and run polling) backed
  by the vault's session journal.
- **Capture & triage Notebox** (`GET/POST /api/phone/notebox`,
  `POST /api/phone/notebox/upload` up to 25 MB for voice recordings and files
  with optional desktop API transcription that preserves raw audio,
  `GET /api/phone/notebox/:id/attachment` with HTTP `Range` support for remote
  audio playback, `PATCH /api/phone/notebox/:id`, and
  `POST /api/phone/notebox/:id/promote` into a task or companion chat).
- **Work Today & this week** (`GET /api/phone/today`, `POST /api/phone/tasks`,
  `POST /api/phone/tasks/:id/complete`, `POST /api/phone/tasks/:id/handover`,
  `POST /api/phone/recurring/:id/complete`, and `POST /api/phone/practices/toggle`).

## The screen

- **Header**: the vault's name and whether the studio is reachable.
- **Home**: the pinned number and its age, one text field (500 characters) and
  **Queue**, the waiting drafts, and **Unpair this phone**.
- **Studio**: decisions, tasks, goals, and projects, and the time that reading
  was taken.
- **Chat**: the conversation, and a box labeled **Message the companion**.

On a first visit the page offers to be added to the Home Screen. That is what
lets the shell open with the studio quit; without it the phone still works, it
just needs the studio to be reachable each time.

## Rules and behaviour

- **A phone never posts money.** Only the companion does, from a chat turn, using
  its phone-draft tool. The phone's door has no route that creates a transaction.
- **A draft survives the studio being quit.** It is held on the phone and reaches
  the vault when the studio is reachable again. A chat does the same.
- **The phone may see the live work.** Pending decisions, open goals, open
  projects, and open tasks. It may answer a pending decision. It may not open the
  ledger, a document editor, or Blueprints.
- **A locked or archived area is invisible to the phone.** Its goals, projects,
  tasks and Notebox captures are left out of the phone's lists, and a task filed
  to that area — or pointing at its project or goal — cannot be completed or
  handed to the companion from the phone.
- **It answers only what it can show you.** A decision's body arrives in full, and
  **Read the full decision** opens it before **Approve** becomes available. A body
  longer than 4,000 characters is not sent at all: the phone says to answer that
  one in the studio, and the door refuses an approval of it, so no tap writes
  content you never saw.
- **Chat goes through the studio door.** The phone holds no companion token and
  cannot reach the companion's ports.
- **A cached metric or studio reading says when it was read.**
- A connected agent — one you paired under [Agents](./25-agents.md) — cannot see
  or post phone drafts; the tools are the companion's own.
- A draft resolves exactly once: a second post answers "already posted", so a
  double press cannot produce two transactions.
- The queue holds up to 100 waiting drafts; the phone keeps one locally if the
  queue is full and retries. Resolved drafts are kept for a year so a phone that
  was offline when its draft posted finds the answer instead of sending it again.
- There is no receipt photo, no notification, and no second metric.

## Tips and edge cases

- **The phone says "Waiting for your studio" but the app is open.** The door is
  off, the address is wrong, or the tunnel is down. Settings → Phone names its
  own bind error; the address field refuses anything but a bare `https://` origin.
- **The studio closes when I click X, and my phone goes offline.** Turn on
  **Keep running in tray** under **Settings → Phone**. Closing the window then
  hides LifeQuest to the system tray while keeping `127.0.0.1:8647` listening;
  click the tray icon (or the LifeQuest shortcut) to bring the window back, or
  right-click the tray icon and choose **Quit LifeQuest** to stop it.
- **The studio was closed while a draft or a chat was waiting.** Nothing is lost:
  the phone keeps it, and sends it after the studio opens. A draft posts only
  when you confirm it in chat.
- **The pair code expired.** Press **Pair a phone** again; the countdown is the
  whole lifetime of a code.
- **A phone was lost.** Press **Forget** beside it in Settings → Phone. The
  drafts it queued stay in the vault for the companion; nothing else is reachable
  without it.
- **A vault switch.** Phones are paired to a vault *and* to this machine, so
  another vault starts with none and asks you to pair again. Phone access and the
  address are settings of this machine, not of the vault.
- **The vault moved, or the app was reinstalled.** The phone says it is no longer
  paired. That is the design: the record that authorises a phone lives on the
  machine that paired it, not in the vault, so pairing again is the whole fix.
- **The metric is a dash.** Either no rate is set for a mixed-currency total, or
  the Finance kit is not installed in this vault; the phone says which.
- **iOS storage.** A draft or a chat that has not reached the studio yet lives in
  the phone's browser storage. Installing to the Home Screen and letting the app
  sync when the studio is open both help; a phone the app has not opened in months
  may lose an unsynced draft. The companion posts what did arrive.

## Related

- [The Companion](./24-companion.md)
- [Finance kit](./20-finance-kit.md)
- [Agents](./25-agents.md)
- [Settings](./28-settings.md)
- [Security](./29-security.md)
- [Phone laws](../../LAWS/PHONE.md)
