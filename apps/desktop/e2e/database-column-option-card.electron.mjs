/**
 * Drives the real Decision card in a real Electron window and turns what the
 * card actually renders for an `add-column-option` Decision into
 * `e2e/artifacts/database-column-option-card.{json,png}`.
 *
 * Run with the dev server up (`npm run dev`), or through the bench-safe wrapper:
 *
 *   node e2e/database-column-option-card.electron.mjs
 *
 * Exit code 0 = every invariant held. The JSON report is the repeatable
 * artifact; the PNG is the card the operator would answer.
 *
 * What this rig claims, and the input that makes each claim falsifiable:
 *
 *  1. The card is prose about ONE column, not JSON: the lead reads
 *     `Add to the options of the "kind" column in Daily practices.` — the
 *     operator knows which table and which column would change.
 *  2. It is a before/after card: the Options row prints the list the column held
 *     and the list approval would store, so the operator sees the new option list
 *     and not only the addition.
 *  3. Both lists are the real ones from the body — the options the column held
 *     and the options approval would store — comma-joined in order, with the new
 *     choice last.
 *  4. It does not fall through to `GenericBody`: the lead is not "Proposed
 *     change" and no raw body key (`Column id`, `Previous options`, …) is dumped
 *     as a field.
 *  5. The renderer does not rewrite the body: the collapsed "Exact proposal"
 *     parses back deep-equal to the body the harness was handed, so the approve
 *     path still receives exactly what the engine filed.
 *
 * NOT covered here: the engine's propose/apply behaviour (that is
 * `tests/database-write-policy-e2e.test.ts`).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, nativeTheme } from "electron";

// An occluded window stops painting, and a window that stops painting stops
// firing requestAnimationFrame: a rig that waits on a frame then hangs until its
// watchdog instead of failing.
app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");

const here = path.dirname(fileURLToPath(import.meta.url));
const artifactsDir = path.join(here, "artifacts");
const url = process.env.LIFEQUEST_E2E_URL ?? "http://127.0.0.1:5173/e2e/decision-body.html";
const DEFAULT_SIZE = { width: 1280, height: 900 };

const fixture = JSON.parse(
  fs.readFileSync(path.join(here, "fixtures/decision-database-column-option.json"), "utf8"),
);

const SAMPLE_CARD = `(() => {
  const text = (el) => ((el && el.textContent) || "").trim();
  const proposal = document.querySelector(".decision-proposal");
  const source = document.querySelector(".decision-source pre");
  let readable = "";
  if (proposal) {
    const clone = proposal.cloneNode(true);
    const sourceBlock = clone.querySelector(".decision-source");
    if (sourceBlock) sourceBlock.remove();
    readable = (clone.textContent || "").trim();
  }
  const leads = Array.from(document.querySelectorAll(".decision-proposal .decision-lead")).map(text);
  const rows = Array.from(document.querySelectorAll(".decision-proposal [data-decision-field]")).map((el) => {
    const name = el.querySelector(".decision-field__name, .decision-diff__name");
    return {
      field: text(name),
      fieldTitle: name ? name.getAttribute("title") : null,
      cells: Array.from(el.querySelectorAll(".decision-field__was, .decision-field__now")).map((cell) => ({
        text: text(cell),
        title: cell.querySelector("[title]") ? cell.querySelector("[title]").getAttribute("title") : null
      }))
    };
  });
  const inbox = document.querySelector(".decisions-inbox");
  return {
    viewport: { width: window.innerWidth, height: window.innerHeight },
    inboxWidth: inbox ? Math.round(inbox.getBoundingClientRect().width) : null,
    hasProposal: !!proposal,
    hasExactProposal: !!document.querySelector(".decision-proposal .decision-source"),
    lead: leads[0] ?? "",
    leads,
    columns: Array.from(
      document.querySelectorAll(".decision-proposal table.decision-fields thead th"),
    ).map(text),
    // A before/after row prints the value it had and the value it takes; a
    // before-only row prints just the one it removes.
    cellCounts: rows.map((row) => row.cells.length),
    rows,
    readable,
    exactPayload: source ? source.textContent : null
  };
})()`;

const errors = [];
const failure = (message) => {
  errors.push(message);
  return message;
};

function waitFor(win, expression, label, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const poll = async () => {
      let value;
      try {
        value = await win.webContents.executeJavaScript(expression);
      } catch {
        // The dev server can reload the page mid-wait, which clears the harness
        // globals: that is "not ready yet".
        value = undefined;
      }
      if (value) {
        resolve(value);
        return;
      }
      if (Date.now() > deadline) {
        reject(new Error(`timed out waiting for ${label}`));
        return;
      }
      setTimeout(poll, 50);
    };
    void poll();
  });
}

async function main() {
  nativeTheme.themeSource = "dark";

  const win = new BrowserWindow({
    width: DEFAULT_SIZE.width,
    height: DEFAULT_SIZE.height,
    show: false,
    backgroundColor: "#1a1917",
    webPreferences: { contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });
  win.setContentSize(DEFAULT_SIZE.width, DEFAULT_SIZE.height);
  win.showInactive();

  const consoleErrors = [];
  win.webContents.on("console-message", (event) => {
    if (event.level === "error") consoleErrors.push(event.message);
  });

  await win.loadURL(url);
  await waitFor(win, "Boolean(window.decisionBodyReady)", "decisionBodyReady");

  const committed = await win.webContents.executeJavaScript("window.decisionBodyCommits ?? 0");
  await win.webContents.executeJavaScript(
    `window.renderDecisionBody({ target: ${JSON.stringify(fixture.target)}, ` +
      `body: ${JSON.stringify(fixture.body)}, previous: null })`,
  );
  await waitFor(
    win,
    `(window.decisionBodyCommits ?? 0) > ${committed}`,
    "the option card to commit",
  );
  const card = await win.webContents.executeJavaScript(SAMPLE_CARD);

  const checks = {};
  const body = fixture.body;

  // ── the lead names the column and the table ──────────────────────────────
  // ChangeTable appends its own count sentence in diff mode ("1 field would
  // change"), so the contract is the lead it starts with.
  const wantLead = `Add to the options of the "${body.columnName}" column in ${body.databaseName}.`;
  checks.lead = card.lead;
  checks.leadMatchesContract = card.lead.startsWith(wantLead);
  if (!checks.leadMatchesContract) {
    failure(`lead read "${card.lead}", expected it to start with "${wantLead}"`);
  }

  // ── a before/after card, not a before-only one ───────────────────────────
  checks.cellCounts = card.cellCounts;
  if (JSON.stringify(card.cellCounts) !== JSON.stringify([2])) {
    failure(`card rows read ${JSON.stringify(card.cellCounts)} values each, expected before and after`);
  }

  // ── both option lists are shown, in order, as the body holds them ─────────
  const row = card.rows[0];
  checks.field = row?.field ?? null;
  checks.now = row?.cells[0]?.text ?? null;
  checks.proposed = row?.cells[1]?.text ?? null;
  if (checks.field !== "Options") {
    failure(`the change is labelled ${JSON.stringify(checks.field)}, expected "Options"`);
  }
  if (checks.now !== body.previousOptions.join(", ")) {
    failure(
      `"Now" read ${JSON.stringify(checks.now)}, expected ${JSON.stringify(body.previousOptions.join(", "))}`,
    );
  }
  if (checks.proposed !== body.options.join(", ")) {
    failure(
      `"Proposed" read ${JSON.stringify(checks.proposed)}, expected ${JSON.stringify(body.options.join(", "))}`,
    );
  }

  // ── no generic fallback, no dumped body keys ─────────────────────────────
  checks.leadIsGeneric = card.lead === "Proposed change" || card.lead.startsWith("Proposed change.");
  if (!card.hasProposal) failure("the card rendered no structured proposal");
  if (checks.leadIsGeneric) failure("the card fell through to GenericBody");
  checks.dumpedKeys = ["Column id", "Previous options", "Database name", "Row"].filter(
    (key) => card.readable.includes(key) || card.rows.some((entry) => entry.field === key),
  );
  if (checks.dumpedKeys.length > 0) {
    failure(`the card dumped raw body keys as fields: ${checks.dumpedKeys.join(", ")}`);
  }

  // ── the approve path receives the filed body unchanged ───────────────────
  let exact = null;
  try {
    exact = card.exactPayload ? JSON.parse(card.exactPayload) : null;
  } catch {
    failure("the exact proposal block did not parse as JSON");
  }
  checks.exactPayloadUnchanged = exact !== undefined && JSON.stringify(exact) === JSON.stringify(body);
  if (!card.hasExactProposal) failure("the card has no collapsed exact proposal");
  if (checks.exactPayloadUnchanged !== true) failure("the card rewrote the body it was handed");

  // ── the card keeps the inbox's 52rem column ──────────────────────────────
  checks.inboxWidth = card.inboxWidth;
  if (checks.inboxWidth === null || checks.inboxWidth > 832) {
    failure(`inbox rendered ${checks.inboxWidth}px wide, wider than the 52rem column`);
  }

  checks.consoleErrors = consoleErrors;

  fs.mkdirSync(artifactsDir, { recursive: true });
  const screenshotPath = path.join(artifactsDir, "database-column-option-card.png");
  // The commit the driver waited on is React's, not the compositor's: capturing
  // straight after it has produced a blank frame before. A short settle lets the
  // card paint, so the artifact shows the screen the operator would answer.
  await new Promise((resolve) => setTimeout(resolve, 250));
  const image = await win.webContents.capturePage();
  fs.writeFileSync(screenshotPath, image.toPNG());
  checks.screenshotBytes = fs.statSync(screenshotPath).size;
  // A blank dark frame is ~5KB; the drawn card is far above this floor, so a
  // capture that painted nothing fails instead of passing as evidence.
  if (checks.screenshotBytes < 15_000) {
    failure(`screenshot is only ${checks.screenshotBytes} bytes — the card probably did not paint`);
  }

  const report = {
    pass: errors.length === 0,
    failures: errors,
    fixture: ["fixtures/decision-database-column-option.json"],
    screenshot: "artifacts/database-column-option-card.png",
    viewport: card.viewport,
    checks,
    card,
  };
  fs.writeFileSync(
    path.join(artifactsDir, "database-column-option-card.json"),
    `${JSON.stringify(report, null, 2)}\n`,
  );

  console.log(`[column-option-card] lead: ${checks.lead}`);
  console.log(`[column-option-card] proposed: ${checks.proposed}`);
  console.log(`[column-option-card] pass: ${report.pass}`);
  if (!report.pass) {
    for (const message of errors) console.error(`[column-option-card] FAIL: ${message}`);
    process.exitCode = 1;
  }

  win.destroy();
  app.quit();
}

app.whenReady().then(main).catch((error) => {
  console.error(`[column-option-card] ${error instanceof Error ? error.stack : String(error)}`);
  process.exitCode = 1;
  app.quit();
});
