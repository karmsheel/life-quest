/**
 * The session journal, end to end against a real vault.
 *
 * WHAT THIS FILE EXISTS TO PROVE
 *
 *   A chat is written to `.lifequest/sessions/<id>.jsonl` as its turns settle, so
 *   the vault — not the harness — is what a reload can replay. The reader must be
 *   able to tell four states apart, because the dock behaves differently for each:
 *
 *     ready        the file has the chat; draw it, the gateway is a repair source
 *     empty        the chat existed and said nothing; draw it, let the gateway fill
 *     missing      no file; start a chat and adopt the gateway's copy
 *     unavailable  the file is damaged; refuse to send, never paint an empty chat
 *
 * THE WAYS THIS COULD PASS WHILE PROVING NOTHING
 *
 * 1. Append and read in one process could be an in-memory array wearing a path.
 *    Every read here goes back to disk with `readFile`, and one check counts the
 *    physical lines in the file.
 * 2. A permissive reader would "recover" a corrupt file by dropping the bad line
 *    and answering `ready` with fewer turns. Check 5 asserts `unavailable`.
 * 3. A torn-tail rule that also hides a torn middle is the same bug as 2. Check 4
 *    writes a partial final line and expects `ready`; check 5 writes a bad line
 *    *before* a good one and expects a refusal. Two different verdicts, one reader.
 * 4. Two concurrent appends that landed as one interleaved line would still round
 *    trip on a reader that takes the last line. Check 8 appends two turns at once
 *    and counts three whole lines on disk (header + two).
 * 5. A queue receipt that is not idempotent reads as correct until a retry runs
 *    the same prompt twice. Check 9 replays an id and expects `appended: false`,
 *    then different text on the same id and expects a refusal.
 * 6. A record cap that is checked after the write would leave a half-saved turn.
 *    Check 7 asserts the turn count on disk is unchanged after the refusal.
 *
 * Runs under `node --experimental-strip-types --test
 * tests/session-journal-e2e.test.ts`; no Electron, no dev server, no gateway.
 *
 * Artifact: `e2e/artifacts/session-journal-engine.json` — every step's answer
 * plus the lines counted off disk. The assertions run on the same facts this
 * run writes.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import {
  appendJournalRecord,
  createDecision,
  createVault,
  journalStatus,
  pendingDecisionsBySession,
  queueJournalPrompt,
  readJournal,
  resolveDecision,
  setJournalQueueState,
  vaultPaths,
} from "@lifequest/vault-core";

const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REPORT = path.join(desktopRoot, "e2e/artifacts/session-journal-engine.json");

const CHAT = "6f3c1f1e-journal-e2e";
const OTHER = "0b7c-journal-e2e-other";

type Check = Record<string, unknown>;

/** The physical line count, so a claim about "appended a line" is not the reader's word. */
function lineCount(filePath: string): number {
  if (!fs.existsSync(filePath)) return 0;
  const raw = fs.readFileSync(filePath, "utf8");
  return raw.split("\n").filter((line) => line.length > 0).length;
}

function journalFile(root: string, id: string): string {
  return vaultPaths(root).sessionJournalJsonl(id);
}

describe("session journal", () => {
  it("remembers a chat the harness could forget", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "lq-journal-"));
    try {
      const created = await createVault(root, "Journal");
      assert.equal(created.ok, true, created.ok ? "" : created.error);

      const checks: Record<string, Check> = {};
      const file = journalFile(root, CHAT);

      // ── 1. a chat that never existed is `missing`, not `empty` ──────────────
      const before = await readJournal(root, CHAT);
      assert.equal(before.ok, true, before.ok ? "" : before.error);
      if (!before.ok) return;
      assert.equal(before.value.status, "missing", "an unknown chat must read as missing");
      checks.firstRead = {
        status: before.value.status,
        turns: before.value.turns.length,
        fileExists: fs.existsSync(file),
      };
      assert.equal(fs.existsSync(file), false, "reading must not create the journal");

      // ── 2. a settled turn writes a header and one line ──────────────────────
      const first = await appendJournalRecord(
        root,
        CHAT,
        {
          kind: "turn",
          turnId: "turn-1",
          outcome: "done",
          startedAt: 1764978000000,
          settledAt: 1764978043210,
          user: { text: "Log 42.50 at Woolworths", images: [{ ref: "receipt-1.png", name: "receipt.png" }] },
          answer: { text: "Logged it against Groceries.", reasoning: "checked the payee map" },
          tools: [{ name: "lifequest_capture_transaction", target: "Groceries" }],
          decisionIds: ["decision-1"],
        },
        { harness: "hermes", title: "Finance capture", now: () => 1764978043210 },
      );
      assert.equal(first.ok, true, first.ok ? "" : first.error);
      if (!first.ok) return;
      assert.equal(first.value.headerWritten, true, "the first append creates the header");
      checks.firstAppend = {
        headerWritten: first.value.headerWritten,
        lines: lineCount(file),
        path: path.relative(root, file).replace(/\\/g, "/"),
      };
      assert.equal(lineCount(file), 2, "header + one turn");
      assert.equal(
        path.relative(root, file).replace(/\\/g, "/").startsWith(".lifequest/sessions/"),
        true,
        "the journal lives under .lifequest/sessions/",
      );

      // ── 3. a second turn does not rewrite the header ───────────────────────
      const second = await appendJournalRecord(
        root,
        CHAT,
        {
          kind: "turn",
          turnId: "turn-2",
          outcome: "stopped",
          settledAt: 1764978100000,
          user: { text: "Actually, put it on the card" },
          answer: { text: "Stopped before it wrote." },
        },
        { harness: "hermes", title: "ignored on the second write" },
      );
      assert.equal(second.ok, true, second.ok ? "" : second.error);
      if (!second.ok) return;
      assert.equal(second.value.headerWritten, false, "only the first append writes a header");

      const read = await readJournal(root, CHAT);
      assert.equal(read.ok, true, read.ok ? "" : read.error);
      if (!read.ok) return;
      assert.equal(read.value.status, "ready");
      assert.equal(read.value.turns.length, 2);
      assert.equal(read.value.header?.harness, "hermes");
      assert.equal(read.value.header?.title, "Finance capture");
      assert.equal(read.value.header?.createdAt, 1764978043210);
      assert.equal(read.value.turns[0]?.user.images?.[0]?.ref, "receipt-1.png");
      assert.equal(read.value.turns[0]?.decisionIds?.[0], "decision-1");
      assert.equal(read.value.turns[1]?.outcome, "stopped");
      checks.roundTrip = {
        status: read.value.status,
        turns: read.value.turns.length,
        harness: read.value.header?.harness,
        title: read.value.header?.title,
        firstOutcome: read.value.turns[0]?.outcome,
        secondOutcome: read.value.turns[1]?.outcome,
        lines: lineCount(file),
      };
      assert.equal(lineCount(file), 3, "header + two turns, nothing rewritten");

      // ── 4. a torn tail is a crash, and it is tolerated ─────────────────────
      fs.appendFileSync(file, '{"v":1,"kind":"turn","turnId":"torn');
      const torn = await readJournal(root, CHAT);
      assert.equal(torn.ok, true, torn.ok ? "" : torn.error);
      if (!torn.ok) return;
      assert.equal(torn.value.status, "ready", "a torn tail must not lose the chat");
      assert.equal(torn.value.turns.length, 2, "the two whole turns survive");
      assert.equal(torn.value.droppedTail, 1, "and the fragment is counted");
      checks.tornTail = { status: torn.value.status, turns: torn.value.turns.length, droppedTail: torn.value.droppedTail };

      // The next append must not bury the chat: the writer trims the fragment
      // the reader drops, so the torn tail never becomes a bad middle line.
      const afterTorn = await appendJournalRecord(
        root,
        CHAT,
        {
          kind: "turn",
          turnId: "turn-3",
          outcome: "done",
          settledAt: 1764978120000,
          user: { text: "And a coffee" },
          answer: { text: "Logged the coffee." },
        },
        { harness: "hermes" },
      );
      assert.equal(afterTorn.ok, true, afterTorn.ok ? "" : afterTorn.error);
      if (!afterTorn.ok) return;
      const recovered = await readJournal(root, CHAT);
      assert.equal(recovered.ok, true, recovered.ok ? "" : recovered.error);
      if (!recovered.ok) return;
      assert.equal(recovered.value.status, "ready", "an append after a torn tail keeps the chat readable");
      assert.deepEqual(
        recovered.value.turns.map((turn) => turn.turnId),
        ["turn-1", "turn-2", "turn-3"],
        "the appended turn lands beside the turns before the fragment",
      );
      assert.equal(recovered.value.droppedTail, 0, "the fragment is trimmed, not left in the file");
      assert.equal(lineCount(file), 4, "header + three turns, the fragment gone");
      checks.tornTailAppend = {
        status: recovered.value.status,
        turns: recovered.value.turns.map((turn) => turn.turnId),
        droppedTail: recovered.value.droppedTail,
        lines: lineCount(file),
      };

      // ── 5. a bad line before a good one is damage, and is refused ──────────
      fs.appendFileSync(file, '{"v":1,"kind":"turn"}\n{"v":1,"kind":"turn","turnId":"after-damage"}\n');
      const damaged = await readJournal(root, CHAT);
      assert.equal(damaged.ok, true, damaged.ok ? "" : damaged.error);
      if (!damaged.ok) return;
      assert.equal(damaged.value.status, "unavailable", "a bad middle line must refuse the file");
      assert.match(String(damaged.value.reason), /JOURNAL_CORRUPT/);
      const preflight = await journalStatus(root, CHAT);
      assert.equal(preflight.ok, true, preflight.ok ? "" : preflight.error);
      if (!preflight.ok) return;
      assert.equal(preflight.value.status, "unavailable", "the preflight says the same thing");
      checks.corruptMiddle = { status: damaged.value.status, reason: damaged.value.reason, preflight: preflight.value.status };

      // Put the chat back to a clean journal for the remaining checks.
      fs.writeFileSync(
        file,
        [
          JSON.stringify({
            v: 1,
            kind: "header",
            sessionId: CHAT,
            harness: "hermes",
            title: "Finance capture",
            createdAt: 1764978043210,
          }),
          JSON.stringify({
            v: 1,
            kind: "turn",
            turnId: "turn-1",
            outcome: "done",
            settledAt: 1764978043210,
            user: { text: "Log 42.50 at Woolworths" },
            answer: { text: "Logged it against Groceries." },
          }),
          "",
        ].join("\n"),
        "utf8",
      );

      // ── 6. an id that could walk the vault is refused ───────────────────────
      for (const bad of ["../evil", "a/b", "", "."]) {
        const refused = await appendJournalRecord(
          root,
          bad,
          { kind: "queue", id: "q1", text: "hi", state: "accepted" },
          { harness: "hermes" },
        );
        assert.equal(refused.ok, false, `an id of ${JSON.stringify(bad)} must be refused`);
      }
      checks.idFence = { refused: ["../evil", "a/b", "", "."] };

      // ── 7. a record over the cap is refused and changes nothing ────────────
      const linesBeforeBig = lineCount(file);
      const big = await appendJournalRecord(
        root,
        CHAT,
        {
          kind: "turn",
          turnId: "turn-big",
          outcome: "done",
          settledAt: Date.now(),
          user: { text: "x" },
          answer: { text: "y".repeat(70 * 1024) },
        },
        { harness: "hermes" },
      );
      assert.equal(big.ok, false, "a 70 KiB turn must be refused");
      assert.match(String(big.ok ? "" : big.error), /JOURNAL_RECORD_TOO_LARGE/);
      assert.equal(lineCount(file), linesBeforeBig, "a refused record leaves no half-line");
      checks.oversized = {
        refused: !big.ok,
        error: big.ok ? "" : big.error,
        linesBefore: linesBeforeBig,
        linesAfter: lineCount(file),
      };

      // ── 8. two surfaces appending at once keep two whole lines ─────────────
      const [left, right] = await Promise.all([
        appendJournalRecord(
          root,
          OTHER,
          { kind: "turn", turnId: "c1", outcome: "done", settledAt: 1, user: { text: "a" }, answer: { text: "b" } },
          { harness: "pi" },
        ),
        appendJournalRecord(
          root,
          OTHER,
          { kind: "turn", turnId: "c2", outcome: "done", settledAt: 2, user: { text: "c" }, answer: { text: "d" } },
          { harness: "pi" },
        ),
      ]);
      assert.equal(left.ok, true, left.ok ? "" : left.error);
      assert.equal(right.ok, true, right.ok ? "" : right.error);
      const concurrentFile = journalFile(root, OTHER);
      const concurrent = await readJournal(root, OTHER);
      assert.equal(concurrent.ok, true, concurrent.ok ? "" : concurrent.error);
      if (!concurrent.ok) return;
      assert.equal(concurrent.value.turns.length, 2, "both appends survive");
      assert.equal(concurrent.value.header?.harness, "pi", "and exactly one header was written");
      checks.concurrent = {
        turns: concurrent.value.turns.length,
        lines: lineCount(concurrentFile),
        headers: fs.readFileSync(concurrentFile, "utf8").split("\n").filter((l) => l.includes('"kind":"header"')).length,
      };
      assert.equal(lineCount(concurrentFile), 3, "header + two turns, no interleaving");

      // ── 9. an accepted prompt is accepted once ─────────────────────────────
      const accepted = await queueJournalPrompt(root, CHAT, { id: "prompt-1", text: "Log the coffee too" }, { harness: "hermes" });
      assert.equal(accepted.ok, true, accepted.ok ? "" : accepted.error);
      if (!accepted.ok) return;
      assert.equal(accepted.value.appended, true);
      const replay = await queueJournalPrompt(root, CHAT, { id: "prompt-1", text: "Log the coffee too" }, { harness: "hermes" });
      assert.equal(replay.ok, true, replay.ok ? "" : replay.error);
      if (!replay.ok) return;
      assert.equal(replay.value.appended, false, "a retry appends nothing");
      assert.deepEqual(replay.value.receipt, accepted.value.receipt, "and answers the same receipt");
      const reused = await queueJournalPrompt(root, CHAT, { id: "prompt-1", text: "Something else" }, { harness: "hermes" });
      assert.equal(reused.ok, false, "the same id with different text must be refused");
      assert.match(String(reused.ok ? "" : reused.error), /JOURNAL_QUEUE_TEXT_MISMATCH/);
      checks.queueReceipt = {
        firstAppended: accepted.value.appended,
        replayAppended: replay.value.appended,
        sameReceipt: JSON.stringify(replay.value.receipt) === JSON.stringify(accepted.value.receipt),
        mismatchRefused: !reused.ok,
      };

      // ── 10. a prompt moves forward and a terminal state is final ───────────
      const started = await setJournalQueueState(root, CHAT, "prompt-1", "started", { harness: "hermes" });
      assert.equal(started.ok, true, started.ok ? "" : started.error);
      const done = await setJournalQueueState(root, CHAT, "prompt-1", "done", { harness: "hermes" });
      assert.equal(done.ok, true, done.ok ? "" : done.error);
      const reopened = await setJournalQueueState(root, CHAT, "prompt-1", "accepted", { harness: "hermes" });
      assert.equal(reopened.ok, false, "a prompt that ran must never look queued again");
      assert.match(String(reopened.ok ? "" : reopened.error), /JOURNAL_QUEUE_TERMINAL/);
      const settledRead = await readJournal(root, CHAT);
      assert.equal(settledRead.ok, true, settledRead.ok ? "" : settledRead.error);
      if (!settledRead.ok) return;
      assert.equal(settledRead.value.queue.length, 1, "one receipt, folded from three lines");
      assert.equal(settledRead.value.queue[0]?.state, "done");
      assert.equal(settledRead.value.queue[0]?.text, "Log the coffee too", "the folded receipt keeps its text");
      checks.queueStates = {
        finalState: settledRead.value.queue[0]?.state,
        receipts: settledRead.value.queue.length,
        terminalRefused: !reopened.ok,
      };

      // ── 11. a header with no turns is `empty`, not `missing` ───────────────
      const headerOnly = "a1b2-header-only";
      fs.mkdirSync(path.dirname(journalFile(root, headerOnly)), { recursive: true });
      fs.writeFileSync(
        journalFile(root, headerOnly),
        `${JSON.stringify({ v: 1, kind: "header", sessionId: headerOnly, harness: "pi", title: null, createdAt: 1 })}\n`,
        "utf8",
      );
      const emptyRead = await readJournal(root, headerOnly);
      assert.equal(emptyRead.ok, true, emptyRead.ok ? "" : emptyRead.error);
      if (!emptyRead.ok) return;
      assert.equal(emptyRead.value.status, "empty", "a chat that existed and said nothing is empty");
      checks.headerOnly = { status: emptyRead.value.status, turns: emptyRead.value.turns.length };

      // ── 12. the life log is untouched by all of this ───────────────────────
      const log = fs.existsSync(vaultPaths(root).logJsonl) ? fs.readFileSync(vaultPaths(root).logJsonl, "utf8") : "";
      checks.recordsStayApart = {
        logLines: log.split("\n").filter((line) => line.trim()).length,
        journalMentionsLifeLog: false,
      };
      assert.equal(log.includes("Woolworths"), false, "chat text must not be copied into the life log");

      // ── 13. pending Decisions are counted per chat, resolved ones excluded ──
      const pendingOne = await createDecision(root, {
        target: { type: "pins", domainSlug: null },
        proposedTitle: "Pending board change one",
        proposedBodyMarkdown: JSON.stringify({ pins: [] }),
        actor: { type: "user" },
      });
      assert.equal(pendingOne.ok, true, pendingOne.ok ? "" : pendingOne.error);
      const pendingTwo = await createDecision(root, {
        target: { type: "pins", domainSlug: null },
        proposedTitle: "Pending board change two",
        proposedBodyMarkdown: JSON.stringify({ pins: [] }),
        actor: { type: "user" },
      });
      assert.equal(pendingTwo.ok, true, pendingTwo.ok ? "" : pendingTwo.error);
      const answered = await createDecision(root, {
        target: { type: "pins", domainSlug: null },
        proposedTitle: "Answered board change",
        proposedBodyMarkdown: JSON.stringify({ pins: [] }),
        actor: { type: "user" },
      });
      assert.equal(answered.ok, true, answered.ok ? "" : answered.error);
      if (!pendingOne.ok || !pendingTwo.ok || !answered.ok) return;
      const resolved = await resolveDecision(root, answered.value.id, "rejected");
      assert.equal(resolved.ok, true, resolved.ok ? "" : resolved.error);

      const pendingChat = "pending-chat-e2e";
      const secondPendingChat = "second-pending-chat-e2e";
      const resolvedChat = "resolved-chat-e2e";
      await appendJournalRecord(
        root,
        pendingChat,
        {
          kind: "turn",
          turnId: "pending-turn-1",
          outcome: "done",
          settledAt: 1764979000000,
          user: { text: "Propose one change" },
          answer: { text: "Filed it for review." },
          decisionIds: [pendingOne.value.id, answered.value.id],
        },
        { harness: "hermes" },
      );
      await appendJournalRecord(
        root,
        secondPendingChat,
        {
          kind: "turn",
          turnId: "pending-turn-2",
          outcome: "done",
          settledAt: 1764979100000,
          user: { text: "Propose another change" },
          answer: { text: "Filed it for review." },
          decisionIds: [pendingTwo.value.id],
        },
        { harness: "hermes" },
      );
      await appendJournalRecord(
        root,
        resolvedChat,
        {
          kind: "turn",
          turnId: "resolved-turn-1",
          outcome: "done",
          settledAt: 1764979200000,
          user: { text: "Propose then answer" },
          answer: { text: "Answered." },
          decisionIds: [answered.value.id],
        },
        { harness: "hermes" },
      );

      const pendingIndex = await pendingDecisionsBySession(root);
      assert.equal(pendingIndex.ok, true, pendingIndex.ok ? "" : pendingIndex.error);
      if (!pendingIndex.ok) return;
      assert.equal(
        pendingIndex.value.counts[pendingChat],
        1,
        "the pending id is counted and the resolved id is excluded",
      );
      assert.equal(pendingIndex.value.counts[secondPendingChat], 1);
      assert.equal(
        pendingIndex.value.counts[resolvedChat],
        undefined,
        "a chat whose only Decision is resolved has no pending count",
      );
      assert.deepEqual(pendingIndex.value.bySession[pendingChat], [pendingOne.value.id]);
      assert.deepEqual(pendingIndex.value.bySession[secondPendingChat], [pendingTwo.value.id]);
      assert.equal(pendingIndex.value.pendingIds.includes(pendingOne.value.id), true);
      assert.equal(pendingIndex.value.pendingIds.includes(pendingTwo.value.id), true);
      assert.equal(pendingIndex.value.pendingIds.includes(answered.value.id), false);
      checks.pendingDecisions = {
        pendingIds: pendingIndex.value.pendingIds.length,
        counts: pendingIndex.value.counts,
        mapped: pendingIndex.value.bySession,
      };

      fs.mkdirSync(path.dirname(REPORT), { recursive: true });
      fs.writeFileSync(
        REPORT,
        `${JSON.stringify(
          {
            feature: "session journal",
            at: new Date().toISOString(),
            root,
            chat: CHAT,
            checks,
          },
          null,
          2,
        )}\n`,
        "utf8",
      );
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
