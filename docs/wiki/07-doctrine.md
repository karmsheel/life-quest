# Doctrine

Doctrine is the five-part definition of every area: its **Beliefs & Premise**,
its **Principles**, its **Vision & Desire**, its **Purpose**, and its **Strategy
(How)**. The Dream page carries four of the five as cards, the Vision page
carries the vision on its own, and the Blueprints page keeps a second door into
the same Strategy (How) document. Each document is plain markdown in the vault,
edited in one live-preview box, and locked when you are done with it. Agents
never write doctrine directly; their changes wait in Decisions.

This page covers the documents and their editor. For the pages that host them,
see [Blueprints](./08-blueprints.md) (Strategy (How) and the week),
[Goals](./10-goals.md) (outcomes), and [Ideal State](./09-ideal-state.md) (your
own future documents, which are not doctrine).

## Where it lives

- Define wing, rail label **Dream**, icon Sparkles, route `/dream`.
- Define wing, rail label **Vision**, icon Telescope, route `/vision`.
- The Strategy (How) document also opens from the Plan wing, rail label
  **Blueprints**, icon Target, route `/blueprints`.
- The editor for one document is a page at `/dream/:slug/:kind`,
  `/vision/:slug/:kind`, or `/blueprints/:slug/:kind`. The index and editor are
  pages, not sheets.
- The **area lens** in the window title bar chooses which areas the indexes
  list. It is a quiet **LIFE** label while zero or one area is unlocked and
  becomes the segmented control, with **LIFE** in the centre, after a second one
  opens.

Return to [Wiki home](./index.md).

## What it is for

An area is more than a folder. Doctrine asks you to state what you believe about
that area of your life, what principles you hold yourself to, what you want it
to look like, why it matters, and how you will get there. The five documents are
read in that order, so the app keeps them as five separate files rather than one
long note. Writing them is a Define activity; the app then uses the same
documents elsewhere: the Life Map shows the active area's Vision & Desire as a
strip, and agents read all five with `get_doctrine` when they need context.

The five kinds are fixed. Their on-disk names are shorter than their rail
labels:

| Kind | Label | File |
|---|---|---|
| `premise` | Beliefs & Premise | `domains/<slug>/premise.md` |
| `principles` | Principles | `domains/<slug>/principles.md` |
| `what` | Vision & Desire | `domains/<slug>/what.md` |
| `why` | Purpose | `domains/<slug>/why.md` |
| `how` | Strategy (How) | `domains/<slug>/how.md` |

Every area has all five files, including the seven seeded areas while they are
still locked — you simply cannot see them until the area is unlocked. Life, the
base area, is a group like any other in the indexes.

## How to use it

1. Choose the **area lens** in the window title bar. **Life** groups the cards
   by every unlocked area, in area sort order; an area lens narrows the list to
   that area alone.
2. Open **Dream** from the rail. Each unlocked area shows four cards: **Beliefs
   & Premise**, **Principles**, **Purpose**, and **Strategy (How)**. A card shows the document
   label, its **Locked** or **Unlocked** badge, and either the rendered markdown
   or, while the body is empty, that kind's coaching paragraph.
3. Click a card to open its editor. The top line reads **Back** · area name ·
   document label; **Back** returns to the Dream index.
4. Write in the **Title** field and in the body box. The body box is one
   continuous page: everything except the paragraph under the caret is rendered
   as markdown, and the paragraph under the caret is its own raw markdown.
   Clicking a rendered paragraph opens it for editing.
5. Click **Save**. The button is disabled until something changed and reads
   **Saving…** while the write runs; a **Saved** line confirms it. When the
   document has changed, an optional **Why did this evolve? (optional)** field
   sits beside **Save** so you can record a short reflection with the revision.
6. When the document says what you want, open the three-dot **Document actions**
   menu at the page's top-right corner and choose its first item, the **Lock**
   switch. The badge beside the document's name changes to **Locked**, the
   writing surface closes, and **Save** goes away.
7. To change a locked document: choose the same **Lock** switch to unlock it
   (only you may), or choose **Propose change**, now in the same menu, fill in
   **Title**, **Rationale (optional)**, and **Proposed body**, and press
   **Submit proposal**. The proposal goes to [Decisions](./23-decisions.md) and
   the document stays locked.
8. To write the Vision & Desire document, open **Vision**. It shows one card per
   unlocked area, labelled **Vision & Desire**, and its editor is the same
   editor at `/vision/:slug/what`. Below the doctrine card, the same page
   carries the **Vision board** — a block document of text, headings, bullets
   and pictures, edited in place — which is a vision document, not doctrine.
   The board follows the **area lens**: on **Life** it is the vault-level board,
   and on an area lens it is that area's own board, titled **<Area> Vision
   board**. Use the **Canvas** / **Document** switch in the board's header to
   choose a visual multi-column mood board or a linear document. In **Canvas**
   each non-heading tile carries an **Expand tile** / **Compact tile** control
   that toggles its span between one and two columns; headings always run the
   full width.
9. To make a picture on the spot, choose **Generate** in the board's **Add**
   toolbar. The inline panel asks for a prompt (**Describe the scene, feeling,
   or future moment you want to visualize…**), a **Size** (Square 1024×1024,
   Landscape 1536×1024 or Portrait 1024×1536) and an optional **Model**
   (default `gpt-image-1`); **Generate & add** sends the request through the
   companion's configured endpoint and files the new picture in the Library,
   then inserts it as a picture block captioned with the model's revised
   prompt. **Close** dismisses the panel, and a refusal stays inline in the
   panel so you can retry without retyping. The generation uses the
   companion's OpenAI-compatible endpoint and its OS-stored API key through the
   sealed transport — the key is never stored in the vault. A vault with no key
   configured says **Configure an API key in Companion settings to generate
   vision images.** A locked or archived area refuses before any call is made.
10. If a vault has no unlocked area at all, either index says **No live areas
    yet.**

## The screen

Dream and Vision wear the shared studio sheet: a grey eyebrow, a 1.5rem
title and a short lead across the full page, with each area's doctrine cards in
a studio panel (2px corners, area name and document count).

**Dream index.** The page opens with the wing eyebrow, the title, and one line: *Beliefs, principles, purpose, and strategy for each area.* One section per unlocked area, headed by the area name. Inside
it, four cards in the order Premise, Principles, Purpose, Strategy (How), each with a lock
badge and a body that is either rendered markdown or the coaching copy for that
kind. Empty is decided on trimmed whitespace, so a body of blank lines still
reads as empty.

**Vision index.** The page opens with the wing eyebrow, the title, and one line: *What each area is reaching for, and the board those pictures sit on.* One card per unlocked area, labelled **Vision & Desire**, same
badge and body rules. The **Vision board** panel follows it on the page.

**Blueprints index.** A list, not cards: one row per unlocked area with a
**Strategy (How)** link and a lock badge. It opens the same `how.md` file as the
Dream card.

**Editor.** A header with the document label, an optional " · area name", its
lock badge and the coaching paragraph; the page's top-right corner holds the
three-dot **Document actions** menu; a **Title** field; the body box; inline
error and status lines; and the action row.

**Actions by lock state.**

| State | What the page offers |
|---|---|
| Unlocked | **Save** (disabled until changed), and the **Lock** switch first in **Document actions** |
| Locked | The **Lock** switch (now set across) and **Propose change**, both in **Document actions**; no writing surface, no **Save** |

**Editor lines and controls.**

| Part | What it is |
|---|---|
| **Back** · area · label | The way out of the editor; **Back** returns to the index that owns it |
| Document label and lock badge | What this file is, and whether it is **Locked** or **Unlocked** |
| Coaching paragraph | The kind's prompt, always visible, never saved |
| Lock hint | `Document is locked. Unlock to edit, or propose a change.` |
| **Title** | The document's frontmatter title, shown and edited separately from the body |
| Body box | One live-preview markdown page; placeholder `Write this document.` |
| Change note | Optional field shown beside **Save** while the document has unsaved changes: `Why did this evolve? (optional)` |
| **Evolution** | Collapsible history section below the action row; reads `Evolution` or `Evolution · N` and starts collapsed |
| Status line | **Saved**, **Locked**, **Unlocked**, or the vault's refusal |
| **Document actions** menu | The page's one control: the **Lock** switch first, then **Propose change** while locked |
| Error line | The vault's reason when a read or write is refused, plus **Retry** after a failed load |

**Propose change dialog.** It opens from the locked document's menu only. The
hint reads `This proposal goes to Decisions. The document stays locked.` It has
a **Title** field (required), a **Rationale (optional)** field, and a **Proposed
body** field prefilled with the current body. **Cancel** closes it; **Submit
proposal** files the Decision and the editor reports `Proposal submitted —
review it under Decisions.`

**Coaching copy.** The editor always shows it under the heading, and an empty
card shows it in place of a body. It is UI copy and is never written into the
file.

> **Beliefs & Premise** — Your Premise refers to the foundational beliefs you hold about this category. What do you believe? What deeply held beliefs are shaping your life? Are your beliefs empowering? Do they move you at a deep level or are they holding you back? What is your Premise for this area of your life, or what would you like it to be?

> **Principles** — Your Principles are the standing rules of conduct and non-negotiable standards you live by in this area. How do you show up, decide, and behave when things are hard or tempting? Name the operating rules that turn your beliefs into consistent action.

> **Vision & Desire** — Your Vision refers to the ideal state you would like to achieve in this important category. Ask yourself: How do you want this area of your life to feel? What do you want it to look like? What do you want to be doing on a consistent basis? Clearly describe your ideal Vision.

> **Purpose** — Your Purpose refers to the compelling reasons behind what you want in this category. What energizes you? What empowers you to take action? What motivates you to achieve your Vision? Describe WHY you want to make the most out of this area of your life.

> **Strategy (How)** — Your Strategy refers to the specific actions that will get you from where you are now to where you want to be. How will you bring your vision into reality? Ask yourself what kind of positive habits, attitudes and action steps you can implement. What’s the RECIPE for the Vision you want to create?

## Rules and behaviour

**Files and frontmatter.** Each document is one markdown file under its area
folder, named after its kind. The frontmatter holds `title`, `locked`, and
`updatedAt`; the body below it is exactly the markdown you wrote. A missing
doctrine file is created empty with the default label as its title when the area
is loaded, so an older vault gains `premise.md` and `principles.md` without
failing to open.

**Editing.** The editor keeps a draft in memory and writes only on **Save**. A
changed title is saved only when it is non-empty; clearing the title keeps the
file's existing title. Unsaved edits are lost when you leave the page or reload
the vault, because a reload re-reads the file and resets the draft.

**Locking.** The lock is per document, and each of the five locks independently.
It lives in the document's **Document actions** menu, as the menu's first item —
the same three-dot control and the same leading switch on every lockable page,
with the Dashboard's **Pin board** and a library note's **Propose change** and
**Delete note** following it. The item is a switch, not a button that names an
action: choosing it flips the state and leaves the menu open while the track and
the page behind it change together; the row reads **Saving…** while the write is
in flight, and its accessible name is **Lock this document** or **Unlock this
document** in the state it will move to. A locked document cannot be edited in
place: the body box becomes read-only, the title field is read-only, and
**Save** is not offered. Its text can still be selected and copied. Only the
operator can lock or unlock; the vault rejects a lock change requested by an
agent with `Only the user can lock or unlock documents`.

**Proposals.** The operator can propose only while the document is locked; the
vault answers `Document must be locked before proposing a change` otherwise. An
agent's change to a doctrine document is always filed as a pending Decision, and
does not touch the file. **Approve** writes the proposed body, and the proposed
title when the proposal carries one, and leaves the lock exactly as it was.
**Reject** leaves the file untouched. Unlocking does not apply or dismiss a
pending proposal.

**Undo is not an unlock.** Approving a Decision about a locked document does not
unlock it. If you want the approved text to be editable in place afterwards, you
still have to choose the **Lock** switch to unlock it.

**The area lens.** The lens filters the indexes only: the **Life** lens groups
every unlocked area, and an area lens narrows the list to that area. Doctrine is
stored per area, so there is no unassigned doctrine. A locked area's doctrine
does not exist for the app: no card, no editor, no Decision, and the companion's
`get_document` answers not found. See
[LAWS/DOMAIN-FILTER.md](../../LAWS/DOMAIN-FILTER.md).

**Live markdown.** The editor splits the note at blank lines into blocks and
joins them back losslessly. Enter ends the current block and opens the next;
Backspace at the very start of a block joins it to the one above; a blank line
you type stays a blank line in the file. Inside a fenced code block, Enter is a
newline, not a paragraph break, and a list item continues the list when you
press Enter on a non-empty item. The formatting keys are Ctrl/Cmd+B for bold,
Ctrl/Cmd+I for italic, Ctrl/Cmd+U for underline (`<u>` in the file), and
Ctrl/Cmd+1 through Ctrl/Cmd+6 for a heading on the caret's line, with Ctrl/Cmd+0
returning that line to prose.

**Images.** Paste or drop an image into the body box. PNG, JPEG, GIF, and WebP
are accepted up to 8 MB. The file is saved in the vault's unified Library asset
store (`assets/`), and markdown citing it (`![](asset:<uuid>)`) is inserted
where the caret was. Other image types and larger files are refused. The image
is filed under the document's area, so a locked area's picture does not render.
Images an older vault saved under `domains/<slug>/media/<id>.<ext>` still render
from `![](media/<id>.<ext>)`.

**The law.** The doctrine law is short and the app follows it: each area must
hold the five sections; a locked document must not be edited in place; agents
must not lock or unlock; and an agent change to a locked document must appear as
a pending Decision. Read it in [LAWS/DOCTRINE.md](../../LAWS/DOCTRINE.md).

**History.** A save appends `document.updated` to the Life log, and a lock
change appends `document.lock_changed`, both naming the document and who did it.
They appear on the [Log](./26-log.md) page.

## Evolution & history

Every real change to a doctrine document leaves an append-only snapshot, so
**Beliefs & Premise**, **Principles**, and the other three documents keep their
own evolution record rather than only the latest text.

- **Where it lives.** One JSONL file per document kind per area:
  `domains/<slug>/history/<kind>.jsonl` (for example
  `domains/health/history/premise.jsonl`). Each line is one revision with its
  id, timestamp (`savedAt`), the new and previous title and body, the optional
  note, the source, and the actor. Nothing rewrites the file; each change is
  appended.
- **When a revision is recorded.** Saving a document in the editor appends a
  `source: "save"` revision only when the title or the body actually changed; a
  save that changes neither records nothing. Approving a doctrine
  [Decision](./23-decisions.md) appends a `source: "decision"` revision carrying
  the Decision's rationale as the note and the Decision's actor. A locked
  document cannot be saved in place, so nothing is recorded until it is unlocked
  or a Decision is approved.
- **The change note.** While the document is unlocked and has unsaved changes,
  the **Why did this evolve? (optional)** field appears beside **Save**. Its text
  is trimmed, capped at 500 characters, and stored as the revision's note; leaving
  it blank stores no note. It clears after a successful save.
- **The Evolution panel.** Below the editor's action row sits a quiet,
  collapsed **Evolution** section (`Evolution · N` once revisions exist). It is
  visible both while the document is unlocked and while it is locked, so you can
  review how a locked Premise or Principles document evolved. Expanding it lists
  the revisions newest first with the date and time, who made the change (**You**
  or the agent's name), whether it was **Saved** or an **Approved decision**, the
  note when there is one, and a compact line diff of the previous body against
  the new body: removed lines are marked `-`, added lines `+`, and long unchanged
  stretches are folded into a count so the changes stand out. When no revisions
  exist it reads `No revisions yet — each save records how your thinking evolved.`
- **The companion.** Agents read the timeline with the `get_doctrine_history`
  tool, passing a `domainSlug` and a `kind`, which returns
  `{ domainSlug, kind, revisions }` newest first. A locked or archived area
  answers not found, a connected agent outside its grant sees `NOT_FOUND`, and
  one inside the grant sees the revisions. Reading history never changes data, so
  `get_doctrine_history` is a read-only tool.

## Tips and edge cases

- **Save is not automatic here.** Unlike the Daily Journal, Review, and Ideal
  State editors, the doctrine editor has no autosave. If you close it with
  unsaved text, that text is gone.
- **The Dream page does not show Vision & Desire.** That document has its own
  page and its own card there. The Dream cards are exactly four: Premise,
  Principles, Purpose, Strategy (How).
- **Strategy (How) has two doors but one file.** Editing it from Dream and from
  Blueprints edits `domains/<slug>/how.md`; there is no second Strategy
  document.
- **The Vision board is not doctrine.** It is a block document: the Life lens
  edits `assets/board.json`, and an area lens edits
  `domains/<slug>/vision-board.json`. It is drawn below the doctrine cards on
  the Vision page, with its own picture blocks, layout (`canvas` or `document`),
  per-tile `span` (`1` or `2`) and autosave; the doctrine document beside it is
  still the area's formal vision. The area lens decides which board you are
  editing, and a locked or archived area's board is neither read nor written. A
  vault from before the asset consolidation is read from the legacy
  `images/board.json` until its migration moves it. Pictures dropped on an area
  board are filed under that area in the Library, and an asset cited by an area
  board refuses deletion until its block is removed. The `get_vision_board` tool
  accepts an optional `domainSlug` (`"life"` or omitted for the Life board, a
  live area slug for an area board) and answers the layout and blocks.
- **Generated pictures are Library assets.** **Generate** on the Vision board
  calls the companion's OpenAI-compatible endpoint with the OS-stored API key
  (bound to that endpoint, never stored in the vault), sniffs the returned bytes
  as PNG, JPEG, GIF or WebP before saving, and files the picture under the
  active live area with the tags `vision` and `ai-generated`. A refused or
  corrupt response writes nothing, and a locked or archived area never spends
  an API call.
- **A locked document does not freeze the companion's view.** Agents can still
  read it with `get_doctrine`; only writing is gated.
- **Proposals are compared, not merged.** The Decisions card shows the current
  and proposed body, so read the diff before approving.
- **Empty is empty.** An all-whitespace body shows the coaching copy on the
  card, even if you once typed spaces into it.
- **The lock is one click deeper than it used to be.** It is the first item of
  the **Document actions** menu rather than a control beside the title; the
  badge beside the title is the state, and the menu is the switch.
- **A locked area shows nothing, not a locked card.** You cannot see, propose
  against, or approve a Decision into an area that is still locked; unlock it in
  Settings → Areas first. See [Areas](./05-areas.md).

## Related

- [Wiki home](./index.md)
- [Areas](./05-areas.md)
- [Blueprints](./08-blueprints.md)
- [Ideal State](./09-ideal-state.md)
- [Decisions](./23-decisions.md)
- [The Log](./26-log.md)
