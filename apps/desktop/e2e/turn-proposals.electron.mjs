/**
 * Drives the turn inspector band on the chat harness's journal page and turns
 * the result into `e2e/artifacts/turn-proposals.{json,png}`.
 *
 * Run with the dev server up:
 *
 *   LIFEQUEST_E2E_URL="http://127.0.0.1:5173/e2e/chat-panel.html?journal=turns" \
 *     ../../node_modules/.bin/electron e2e/turn-proposals.electron.mjs
 *
 * The claim: a turn that filed Decisions offers the changes it proposed *in the
 * thread* — one collapsed line naming how many, and on open the Decision's own
 * record with the current text beside the proposed one. The fence cards in the
 * reply still carry the summary and the answer; the band is the inspection view,
 * and it reads the vault (`decisionList`) rather than painting the fence JSON.
 *
 * The ways this can fail, written down before the assertions:
 *
 *  1. A turn with no proposal draws a band anyway.
 *  2. The band is not a quiet one-liner at rest: open, wrapping, or unlabelled.
 *  3. The count is wrong, or the line does not say what opening it does.
 *  4. Opening shows no proposal, or more than the turn filed.
 *  5. The proposal is the fence JSON instead of the record: no title, or the
 *     current/proposed panes missing.
 *  6. The panes show the wrong text, or the same text twice: the band must read
 *     `previousBodyMarkdown` and `proposedBodyMarkdown` from the record.
 *  7. The status is not the record's own ("Waiting for you" while pending).
 *  8. The band is not re-read on reopen: answering the Decision must replace
 *     "Waiting for you" with "Approved", and the list read count must rise.
 *  9. The band leaves its turn, or sits above the answer it belongs to.
 * 10. Closing does not fold it back to the line.
 *
 * The real ChatPanel, the real timeline, the real CSS and the real layout
 * engine are shipping code; only the IPC bridge is stubbed, by the harness page.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, nativeTheme } from "electron";

app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");

const here = path.dirname(fileURLToPath(import.meta.url));
const artifactsDir = path.join(here, "artifacts");
const url =
  process.env.LIFEQUEST_E2E_URL ??
  "http://127.0.0.1:5173/e2e/chat-panel.html?journal=turns";

const userDataDir = path.join(artifactsDir, "userdata", "turn-proposals");
fs.mkdirSync(userDataDir, { recursive: true });
app.setPath("userData", userDataDir);

const DEFAULT_SIZE = { width: 1280, height: 900 };
const CURRENT_TEXT = "Build at level 1 dev by default.";
const PROPOSED_TEXT = "Build at level 2 dev by default.";

const SAMPLE = `(() => {
  const box = (el) => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return {
      left: Math.round(r.left), right: Math.round(r.right),
      top: Math.round(r.top), bottom: Math.round(r.bottom),
      width: Math.round(r.width), height: Math.round(r.height)
    };
  };
  const bands = Array.from(document.querySelectorAll("[data-testid='turn-proposals']"));
  return {
    turns: document.querySelectorAll("[data-testid='turn']").length,
    bands: bands.map((band) => {
      const toggle = band.querySelector("[data-testid='turn-proposals-toggle']");
      const body = band.querySelector("[data-testid='turn-proposals-body']");
      const cards = Array.from(band.querySelectorAll("[data-testid='turn-proposal']"));
      const turn = band.closest("[data-testid='turn']");
      const answer = turn ? turn.querySelector("[data-testid='turn-answer']") : null;
      return {
        label: toggle
          ? (toggle.querySelector(".chat-panel__proposals-label")?.textContent ?? "").trim()
          : null,
        action: toggle
          ? (toggle.querySelector(".chat-panel__proposals-action")?.textContent ?? "").trim()
          : null,
        expanded: toggle ? toggle.getAttribute("aria-expanded") : null,
        bodyPresent: Boolean(body),
        lineBox: box(toggle),
        cardCount: cards.length,
        belowAnswer: turn && answer ? box(band).top >= box(answer).bottom - 1 : null,
        insideTurn: turn ? box(band).bottom <= box(turn).bottom + 1 : null,
        cards: cards.map((card) => ({
          title: (card.querySelector(".chat-panel__proposal-title")?.textContent ?? "").trim(),
          status: (
            card.querySelector("[data-testid='turn-proposal-status']")?.textContent ?? ""
          ).trim(),
          lead: (card.querySelector(".decision-lead")?.textContent ?? "").trim(),
          labels: Array.from(card.querySelectorAll(".decision-prose-pane__label")).map((el) =>
            (el.textContent ?? "").trim(),
          ),
          panes: Array.from(card.querySelectorAll(".decision-prose")).map((el) =>
            (el.textContent ?? "").trim(),
          ),
          fields: Array.from(card.querySelectorAll("[data-decision-field]")).map((row) => {
            const name = row.querySelector(".decision-field__name, .decision-diff__name");
            const cells = row.classList.contains("decision-diff")
              ? [row.getAttribute("data-was") ?? "", row.getAttribute("data-now") ?? ""]
              : Array.from(row.querySelectorAll(".decision-field__was, .decision-field__now")).map(
                  (cell) => (cell.textContent ?? "").trim(),
                );
            return [(name?.textContent ?? "").trim(), ...cells];
          }),
        })),
      };
    }),
    reads: window.__lqDecisionListReads ?? 0,
  };
})()`;

const failures = [];
const check = (label, condition, detail) => {
  if (!condition) failures.push(`${label}: ${detail}`);
  return Boolean(condition);
};

async function main() {
  fs.mkdirSync(artifactsDir, { recursive: true });
  nativeTheme.themeSource = "dark";

  const win = new BrowserWindow({
    ...DEFAULT_SIZE,
    show: false,
    backgroundColor: "#1a1917",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });

  const run = (expression) => win.webContents.executeJavaScript(expression, true);
  const waitFor = async (expression, label, timeoutMs = 8_000) => {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
      if (await run(expression)) return;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error(`timed out waiting for ${label}`);
  };

  const timeout = setTimeout(() => {
    console.error("turn-proposals: timed out after 90s");
    app.exit(1);
  }, 90_000);

  try {
    // The harness's userData dir persists between runs, and Chromium would
    // happily serve the previous run's module graph from it — a fixture edited
    // since the last run must not be measured through a stale cache.
    await win.webContents.session.clearCache();
    await win.loadURL(url);
    await run("window.chatPanelHarnessReady.then(() => true)");
    win.setContentSize(DEFAULT_SIZE.width, DEFAULT_SIZE.height);
    await new Promise((resolve) => setTimeout(resolve, 250));
    win.showInactive();
    win.webContents.focus();

    // ── At rest: one line, only on the turn that filed a Decision ──────────
    const atRest = await run(SAMPLE);
    check(
      "the journal drew its three turns",
      atRest.turns === 3,
      `${atRest.turns} turn(s)`,
    );
    check(
      "only the turn with a proposal draws a band",
      atRest.bands.length === 1,
      `${atRest.bands.length} band(s)`,
    );

    const band = atRest.bands[0];
    if (!band) throw new Error("the proposal band never rendered");

    check(
      "the band names how many proposals the turn filed",
      band.label === "2 proposals in this turn",
      JSON.stringify(band.label),
    );
    check(
      "the line says what opening it does",
      band.action === "Inspect",
      JSON.stringify(band.action),
    );
    check("the band starts closed", band.expanded === "false", `aria-expanded ${band.expanded}`);
    check("no proposal body at rest", !band.bodyPresent, "the body was mounted");
    check(
      "the collapsed band is one row high",
      band.lineBox && band.lineBox.height <= 34,
      `line ${band.lineBox?.height}px tall`,
    );
    check(
      "the band sits under the answer it belongs to",
      band.belowAnswer === true,
      `below the answer: ${band.belowAnswer}`,
    );

    const shotClosed = path.join(artifactsDir, "turn-proposals-closed.png");
    fs.writeFileSync(shotClosed, (await win.webContents.capturePage()).toPNG());

    // ── Opened: the vault's record, current beside proposed ────────────────
    const readsAtRest = atRest.reads;
    await run(
      "document.querySelector(\"[data-testid='turn-proposals-toggle']\").click()",
    );
    await waitFor(
      "document.querySelector(\"[data-testid='turn-proposals-toggle']\")?.getAttribute('aria-expanded') === 'true' && document.querySelectorAll(\"[data-testid='turn-proposal']\").length === 2",
      "the band to open on its two proposals",
    );
    await new Promise((resolve) => setTimeout(resolve, 150));

    const opened = await run(SAMPLE);
    const openBand = opened.bands[0];
    check(
      "opening reads the vault's Decisions list",
      opened.reads > readsAtRest,
      `reads ${readsAtRest} -> ${opened.reads}`,
    );
    check(
      "the band says how to fold it again",
      openBand?.action === "Hide",
      JSON.stringify(openBand?.action),
    );
    check(
      "the turn's two proposals are drawn",
      openBand?.cardCount === 2,
      `${openBand?.cardCount} card(s)`,
    );
    const card = openBand?.cards?.[0];
    const row = openBand?.cards?.[1];
    check(
      "the proposal carries the record's title, not the fence JSON",
      typeof card?.title === "string" && card.title.includes("Project rule"),
      JSON.stringify(card?.title),
    );
    check(
      "a pending proposal says it waits for the operator",
      card?.status === "Waiting for you",
      JSON.stringify(card?.status),
    );
    check(
      "the proposal offers current and proposed panes",
      JSON.stringify(card?.labels) === JSON.stringify(["Current", "Proposed"]),
      JSON.stringify(card?.labels),
    );
    check(
      "the panes read the record's two texts",
      card?.panes?.[0] === CURRENT_TEXT && card?.panes?.[1] === PROPOSED_TEXT,
      JSON.stringify(card?.panes),
    );
    check(
      "the database proposal is drawn as the inbox's field diff",
      row?.title === "Transactions row — Woolworths" &&
        row?.lead === "Update a row in Transactions. Amount: 42.5 → 45.",
      JSON.stringify({ title: row?.title, lead: row?.lead }),
    );
    check(
      "the row's own cell is shown before and after",
      JSON.stringify(row?.fields?.[0]) === JSON.stringify(["Amount", "42.5", "45"]),
      JSON.stringify(row?.fields),
    );
    check(
      "the band stays inside its turn",
      openBand?.insideTurn === true,
      `inside the turn: ${openBand?.insideTurn}`,
    );

    // The transcript scrolls under the composer; the artifact must show the
    // opened proposal, not the sliver that happens to fit at the bottom.
    await run(
      "document.querySelector(\"[data-testid='turn-proposal']\")?.scrollIntoView({ block: 'center' })",
    );
    await new Promise((resolve) => setTimeout(resolve, 200));

    const shotOpen = path.join(artifactsDir, "turn-proposals-open.png");
    fs.writeFileSync(shotOpen, (await win.webContents.capturePage()).toPNG());

    // ── Reopened after the answer: the status is re-read, not cached ───────
    await run("window.__lqSetDecisionStatus('approved')");
    await run(
      "document.querySelector(\"[data-testid='turn-proposals-toggle']\").click()",
    );
    await waitFor(
      "document.querySelector(\"[data-testid='turn-proposals-toggle']\")?.getAttribute('aria-expanded') === 'false'",
      "the band to close",
    );
    const readsAfterClose = await run("window.__lqDecisionListReads ?? 0");
    await run(
      "document.querySelector(\"[data-testid='turn-proposals-toggle']\").click()",
    );
    await waitFor(
      "document.querySelector(\"[data-testid='turn-proposal-status']\")?.textContent.trim() === 'Approved'",
      "the answered proposal to read Approved",
      5_000,
    );
    const reopened = await run(SAMPLE);
    check(
      "reopening reads the list again",
      reopened.reads > readsAfterClose,
      `reads ${readsAfterClose} -> ${reopened.reads}`,
    );
    check(
      "the answered proposal stops reading Waiting for you",
      reopened.bands[0]?.cards?.[0]?.status === "Approved",
      JSON.stringify(reopened.bands[0]?.cards?.[0]?.status),
    );

    // ── Folded back to the line ────────────────────────────────────────────
    await run(
      "document.querySelector(\"[data-testid='turn-proposals-toggle']\").click()",
    );
    await waitFor(
      "document.querySelector(\"[data-testid='turn-proposals-toggle']\")?.getAttribute('aria-expanded') === 'false'",
      "the band to fold back",
    );
    const folded = await run(SAMPLE);
    check(
      "closing leaves the one-line band and no body",
      folded.bands[0]?.bodyPresent === false &&
        folded.bands[0]?.action === "Inspect",
      JSON.stringify(folded.bands[0]?.action),
    );

    const shot = path.join(artifactsDir, "turn-proposals.png");
    fs.writeFileSync(shot, (await win.webContents.capturePage()).toPNG());

    const report = {
      pass: failures.length === 0,
      failures,
      atRest,
      opened: { band: openBand, reads: opened.reads },
      reopened: { band: reopened.bands[0], reads: reopened.reads },
      shots: { closed: shotClosed, open: shotOpen, thread: shot },
    };

    const reportFile = path.join(artifactsDir, "turn-proposals.json");
    fs.writeFileSync(reportFile, `${JSON.stringify(report, null, 2)}\n`);

    console.log(`band: ${band.label}`);
    console.log(`report: ${reportFile}`);
    console.log(`shot: ${shot}`);
    for (const failure of failures) console.log(`FAIL ${failure}`);
    console.log(report.pass ? "turn proposals: PASS" : "turn proposals: FAIL");

    clearTimeout(timeout);
    app.exit(report.pass ? 0 : 1);
  } catch (error) {
    clearTimeout(timeout);
    console.error(`turn-proposals: ${error instanceof Error ? error.stack : error}`);
    app.exit(1);
  }
}

app.on("window-all-closed", () => {});

app
  .whenReady()
  .then(main)
  .catch((error) => {
    console.error(`turn-proposals: ${error instanceof Error ? error.stack : error}`);
    app.exit(1);
  });
