/**
 * Drives the decision-body harness in a real Electron window and turns what the
 * card actually renders into `e2e/artifacts/decision-body.{json,png}`.
 *
 * Run with the dev server up (`npm run dev`):
 *
 *   node e2e/decision-body.electron.mjs
 *
 * Exit code 0 = every invariant held. The JSON report is the repeatable
 * artifact: same command, same table, no eyeballing the app required.
 *
 * What this rig claims, and the input that makes each claim falsifiable:
 *
 *  1. The filed body shows raw relation ids. Rendered as filed, the Category row
 *     reads "Category uncategorized -> 47083ecb…". That is the reported defect,
 *     kept in the artifact so the fix has a before.
 *  2. The read path's labels reach the table. Rendered with `cellLabels`, the
 *     same row reads "Uncategorized -> Groceries".
 *  3. No id survives in the readable area. Waiting for the collapsed "Exact
 *     proposal" block, the card's visible text holds no truncated row id.
 *  4. Nothing is hidden: each labelled cell keeps the raw id in its tooltip, and
 *     the collapsed exact payload still holds the id the apply path will use.
 *  5. The renderer does not rewrite the body: the parsed exact payload is
 *     deep-equal to the body the harness was handed.
 *  6. A page block and a mapping name their data by id too. Rendered as filed, a
 *     bound-table block reads "Finance · transactions", a metric bound to a
 *     column uuid reads "Sum · 8f3d2b41…", and a mapping's column cell is a
 *     truncated uuid.
 *  7. The read path's names reach those surfaces: "Transactions", "Sum ·
 *     Mileage", "Line · Distance", "Scenario 1", and the mapping's "Mileage".
 *  8. The ids are neither hidden nor lost: each block row and mapped-column cell
 *     keeps its raw id in its tooltip, and the exact payload is unchanged.
 *  9. An operator-created database names its FIELDS by id too: every column added
 *     through add_column is a uuid, and as filed the card's Field column reads
 *     `0a1b2c3d…`. The read path's `columnNames` makes it read "Bottle",
 *     "Volume", "Opened On", with the uuid kept as the field's tooltip — on a
 *     single-row write and on every table of a batch insert alike.
 * 10. A dashboard-view Decision names the columns in its Measure and Group by
 *     rows the same way: as filed it reads "sum of 1b2c3d4e…", as read
 *     "sum of Volume", and the stored spec keeps the ids.
 * 11. A library note's domain change is on the card, above the prose: rendered
 *     with the note's previous and proposed tags, the card reads "Domains
 *     Business → Finance" while the Current/Proposed body panes keep the note's
 *     text and no JSON payload appears. This is the update_document domain gap:
 *     the proposal the tool could not file before.
 *
 * NOT covered here: that the main process resolves those names in the first
 * place (the vault-core suites that did that over a real vault went with the
 * unit tests, and nothing here replaces them), and the approve/reject round
 * trip. The write and approval of a domain change are covered by
 * `tests/library-document-domains-e2e.test.ts`.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, nativeTheme } from "electron";

// An occluded window stops painting, and a window that stops painting stops
// firing requestAnimationFrame: a rig that waits on a frame then hangs until its
// watchdog instead of failing, and reports only which step it was on. A rig runs
// hidden beside every other rig in the suite, so it has to keep painting.
app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");

const here = path.dirname(fileURLToPath(import.meta.url));
const artifactsDir = path.join(here, "artifacts");
const url =
  process.env.LIFEQUEST_E2E_URL ?? "http://127.0.0.1:5173/e2e/decision-body.html";
const DEFAULT_SIZE = { width: 1280, height: 900 };

const fixture = JSON.parse(
  fs.readFileSync(path.join(here, "fixtures/decision-row.json"), "utf8"),
);
const targets = JSON.parse(
  fs.readFileSync(path.join(here, "fixtures/decision-page-mapping.json"), "utf8"),
);
const batch = JSON.parse(
  fs.readFileSync(path.join(here, "fixtures/decision-batch.json"), "utf8"),
);
// An operator-created database: every column id is a uuid, so the cell map's
// keys — the card's Field labels — are uuid strings rather than the finance
// kit's readable ids. This is the reported "fields show their ID" case.
const custom = JSON.parse(
  fs.readFileSync(path.join(here, "fixtures/decision-custom-fields.json"), "utf8"),
);
const view = JSON.parse(fs.readFileSync(path.join(here, "fixtures/decision-view.json"), "utf8"));
// A library note re-tagged from one area to another: the one story whose proposal
// is prose, and the one that puts the note's domain change on the card.
const libraryDomains = JSON.parse(
  fs.readFileSync(path.join(here, "fixtures/decision-library-domains.json"), "utf8"),
);
// A project update that rewrites one paragraph of its Notes: the reported card —
// a long body whose change is a few words — so the diff, not a pair of columns,
// is what the operator answers.
const projectNotes = JSON.parse(
  fs.readFileSync(path.join(here, "fixtures/decision-project-notes.json"), "utf8"),
);

/** Everything an operator can read, minus the collapsed "Exact proposal". */
const READABLE = `(() => {
  const proposal = document.querySelector(".decision-proposal");
  const source = document.querySelector(".decision-source pre");
  let readable = "";
  if (proposal) {
    const clone = proposal.cloneNode(true);
    const sourceBlock = clone.querySelector(".decision-source");
    if (sourceBlock) sourceBlock.remove();
    readable = (clone.textContent || "").trim();
  }
  return { readable, exactPayload: source ? source.textContent : null };
})()`;

/**
 * One change row as the operator reads it: the field's name beside the value it
 * takes, or — for prose — the diff block that carries the whole before and
 * after, since a diff does not print two side-by-side cells.
 */
const READ_FIELDS = `
  const readFields = (root) =>
    Array.from(root.querySelectorAll("[data-decision-field]")).map((el) => {
      const name = el.querySelector(".decision-field__name, .decision-diff__name");
      if (el.classList.contains("decision-diff")) {
        return {
          field: text(name),
          fieldTitle: name ? name.getAttribute("title") : null,
          cells: [
            { text: el.getAttribute("data-was") ?? "", title: null },
            { text: el.getAttribute("data-now") ?? "", title: null }
          ]
        };
      }
      const cells = Array.from(
        el.querySelectorAll(".decision-field__was, .decision-field__now"),
      ).map((cell) => ({
        text: text(cell),
        title: cell.querySelector("[title]") ? cell.querySelector("[title]").getAttribute("title") : null
      }));
      return { field: text(name), fieldTitle: name ? name.getAttribute("title") : null, cells };
    });
`;

const SAMPLE = `(() => {
  const text = (el) => ((el && el.textContent) || "").trim();
  const read = ${READABLE};
  ${READ_FIELDS}
  const rows = readFields(document.querySelector(".decision-change") ?? document);
  const inbox = document.querySelector(".decisions-inbox");
  return {
    viewport: { width: window.innerWidth, height: window.innerHeight },
    inboxWidth: inbox ? Math.round(inbox.getBoundingClientRect().width) : null,
    lead: text(document.querySelector(".decision-lead")),
    rows,
    changedRows: document.querySelectorAll(".decision-field--changed").length,
    unchangedSummary: text(document.querySelector(".decision-unchanged summary")) || null,
    readable: read.readable,
    exactPayload: read.exactPayload
  };
})()`;

/** The page card: one row per block, each row carrying the ids it stands for. */
const SAMPLE_BLOCKS = `(() => {
  const text = (el) => ((el && el.textContent) || "").trim();
  const read = ${READABLE};
  const blocks = Array.from(document.querySelectorAll(".decision-block")).map((li) => ({
    kind: text(li.querySelector(".decision-block__kind")),
    detail: text(li.querySelector(".decision-block__detail")),
    title: li.getAttribute("title")
  }));
  const inbox = document.querySelector(".decisions-inbox");
  return {
    viewport: { width: window.innerWidth, height: window.innerHeight },
    inboxWidth: inbox ? Math.round(inbox.getBoundingClientRect().width) : null,
    lead: text(document.querySelector(".decision-lead")),
    blocks,
    readable: read.readable,
    exactPayload: read.exactPayload
  };
})()`;

/** The mapping card: one row per incoming source column. */
const SAMPLE_MAPPING = `(() => {
  const text = (el) => ((el && el.textContent) || "").trim();
  const read = ${READABLE};
  const rows = Array.from(document.querySelectorAll(".decision-fields tbody tr")).map((tr) => {
    const cells = Array.from(tr.querySelectorAll("td"));
    return {
      source: text(cells[0]),
      column: text(cells[1]),
      columnTitle: cells[1] ? cells[1].getAttribute("title") : null
    };
  });
  const inbox = document.querySelector(".decisions-inbox");
  return {
    viewport: { width: window.innerWidth, height: window.innerHeight },
    inboxWidth: inbox ? Math.round(inbox.getBoundingClientRect().width) : null,
    lead: text(document.querySelector(".decision-lead")),
    rows,
    readable: read.readable,
    exactPayload: read.exactPayload
  };
})()`;

/** A batch insert: one card lead, then one after-only list of fields per row. */
const SAMPLE_BATCH = `(() => {
  const text = (el) => ((el && el.textContent) || "").trim();
  const read = ${READABLE};
  ${READ_FIELDS}
  const sections = Array.from(document.querySelectorAll(".decision-section")).map((section) => ({
    lead: text(section.querySelector(".decision-lead")),
    // An insert has no before state: no row may print the value it replaced.
    hasBefore: section.querySelectorAll(".decision-field__was").length > 0,
    rows: readFields(section)
  }));
  const inbox = document.querySelector(".decisions-inbox");
  return {
    viewport: { width: window.innerWidth, height: window.innerHeight },
    inboxWidth: inbox ? Math.round(inbox.getBoundingClientRect().width) : null,
    lead: text(document.querySelector(".decision-proposal .decision-lead")),
    sections,
    readable: read.readable,
    exactPayload: read.exactPayload
  };
})()`;

/** A dashboard-view card: the Measure and Group by rows are its only prose. */
const SAMPLE_VIEW = `(() => {
  const text = (el) => ((el && el.textContent) || "").trim();
  const read = ${READABLE};
  const fields = Array.from(document.querySelectorAll(".settings-field")).map((row) => ({
    label: text(row.querySelector("span")),
    value: text(row.querySelector("p"))
  }));
  return {
    lead: text(document.querySelector(".decision-lead")),
    fields,
    readable: read.readable,
    exactPayload: read.exactPayload
  };
})()`;

/**
 * A library note being re-tagged. Its proposal is prose rather than a JSON body,
 * so this sampler also proves the domain line sits above the body panes the
 * operator already reads.
 */
const SAMPLE_DOMAIN = `(() => {
  const text = (el) => ((el && el.textContent) || "").trim();
  const line = document.querySelector(".decision-card__domain-change");
  const children = line ? Array.from(line.children) : [];
  const panes = Array.from(document.querySelectorAll(".decision-prose"));
  return {
    domainLine: line
      ? {
          label: text(line.querySelector(".muted")),
          from: text(line.querySelector(".decision-value--was")),
          to: text(children[children.length - 1]),
          text: text(line)
        }
      : null,
    paneLabels: Array.from(document.querySelectorAll(".decision-prose-pane__label")).map(text),
    current: panes.length > 1 ? text(panes[0]) : null,
    proposed: panes.length > 0 ? text(panes[panes.length - 1]) : null,
    hasExactProposal: !!document.querySelector(".decision-source")
  };
})()`;

const SAMPLE_DIFF = `(() => {
  const text = (el) => ((el && el.textContent) || "").trim();
  const block = document.querySelector(".decision-diff");
  return {
    lead: text(document.querySelector(".decision-lead")),
    hasDiff: !!block,
    field: text(block && block.querySelector(".decision-diff__name")),
    stat: text(block && block.querySelector(".decision-diff__stat")),
    added: text(block && block.querySelector(".decision-diff__plus")),
    removed: text(block && block.querySelector(".decision-diff__minus")),
    addLines: Array.from(document.querySelectorAll(".decision-diff__line--add")).map(text),
    delLines: Array.from(document.querySelectorAll(".decision-diff__line--del")).map(text),
    inserted: Array.from(document.querySelectorAll(".decision-diff__ins")).map(text),
    deleted: Array.from(document.querySelectorAll(".decision-diff__del")).map(text),
    gaps: Array.from(document.querySelectorAll(".decision-diff__gap summary")).map(text),
    unchangedSummary: text(document.querySelector(".decision-unchanged summary")) || null,
    // The card this replaced was a table with Field / Now / Proposed columns.
    hasTable: !!document.querySelector(".decision-change table"),
    headers: Array.from(document.querySelectorAll(".decision-change thead th")).map(text),
    readable: text(document.querySelector(".decision-proposal"))
  };
})()`;

const errors = [];

const failure = (message) => {
  errors.push(message);
  return message;
};

/**
 * Poll for the state we are waiting on. Never sleep a fixed interval, and never
 * wait on a frame: a hidden window suspends rAF and the wait then never returns.
 */
function waitFor(win, expression, label, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const poll = async () => {
      let value;
      try {
        value = await win.webContents.executeJavaScript(expression);
      } catch {
        // The dev server can reload the page mid-wait (Vite re-optimising a new
        // import), which clears the harness globals: that is "not ready yet".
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

/**
 * Render one body, and return the card as the operator reads it.
 *
 * `previousCells` is the cell map the vault held before the write; the card
 * takes it as the JSON text it renders, so it is stringified here. A library
 * note is the exception: its proposal is markdown, handed over as prose, and a
 * re-tag also carries the two domain lists.
 */
async function render(
  win,
  target,
  body,
  previousCells,
  sampler = SAMPLE,
  name = "card",
  domainChange = null,
) {
  const committed = await win.webContents.executeJavaScript(
    "window.decisionBodyCommits ?? 0",
  );
  const proseTarget = target.type === "library";
  const previous = proseTarget
    ? typeof previousCells === "string"
      ? previousCells
      : null
    : previousCells
      ? JSON.stringify(previousCells, null, 2)
      : null;
  const extras = domainChange
    ? `, proposedDomainSlugs: ${JSON.stringify(domainChange.proposed)}, ` +
      `previousDomainSlugs: ${JSON.stringify(domainChange.previous)}, ` +
      `domainNames: ${JSON.stringify(domainChange.names ?? {})}`
    : "";
  await win.webContents.executeJavaScript(
    `window.renderDecisionBody({ target: ${JSON.stringify(target)}, ` +
      `body: ${JSON.stringify(body)}, previous: ${JSON.stringify(previous)}${extras} })`,
  );
  await waitFor(win, `(window.decisionBodyCommits ?? 0) > ${committed}`, `${name} to commit`);
  return win.webContents.executeJavaScript(sampler);
}

/**
 * "47083ecb…" — the shortId the card falls back to for a raw id. No leading
 * word boundary: a mapped column's id follows its source name with no space.
 */
const SHORT_ID = /[0-9a-f]{8}…/;
/** "category-uncategorized" — a slug-shaped id, shown as prose when unmapped. */
const SLUG_ID = /\b[a-z]+-[a-z-]{4,}\b/;

const rowFor = (sample, field) => sample.rows.find((row) => row.field === field);

/** Two field→name maps are equal regardless of the order the card printed them. */
const sameNameMap = (actual, expected) =>
  Object.keys(actual).length === Object.keys(expected).length &&
  Object.entries(expected).every(([key, value]) => actual[key] === value);

async function main() {
  // The rig opens a real window on the operator's desktop: paint it in the
  // theme the app itself defaults to (tokens.css, [data-theme="dark"]) so a
  // test run is not a white sheet flashing across the screen.
  nativeTheme.themeSource = "dark";

  const win = new BrowserWindow({
    width: DEFAULT_SIZE.width,
    height: DEFAULT_SIZE.height,
    show: false,
    backgroundColor: "#1a1917",
    // A hidden rig shares the machine with every other rig in the suite, and
    // Chromium throttles a backgrounded window's timers: a real 220 ms hold
    // becomes a coin toss without this. Painting is the switch above.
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

  const checks = {};

  // ── as filed: the reported defect, captured on purpose ────────────────────
  const raw = await render(
    win,
    fixture.target,
    fixture.raw,
    fixture.raw.previousCells,
    SAMPLE,
    "row (as filed)",
  );
  const rawCategory = rowFor(raw, "Category");
  checks.rawShowsShortId = Boolean(
    rawCategory && SHORT_ID.test(rawCategory.cells.at(-1)?.text ?? ""),
  );
  checks.rawShowsSlugId = Boolean(
    rawCategory && rawCategory.cells.some((cell) => cell.text === "Category uncategorized"),
  );
  if (!checks.rawShowsShortId) {
    failure("the body as filed no longer shows a relation id — the before state is gone");
  }

  // ── as read: the labels the main process resolved ────────────────────────
  const resolved = await render(
    win,
    fixture.target,
    fixture.resolved,
    fixture.resolved.previousCells,
    SAMPLE,
    "row (as read)",
  );

  const category = rowFor(resolved, "Category");
  checks.categoryNow = category?.cells[0]?.text ?? null;
  checks.categoryProposed = category?.cells.at(-1)?.text ?? null;
  if (checks.categoryNow !== "Uncategorized" || checks.categoryProposed !== "Groceries") {
    failure(
      `Category row read "${checks.categoryNow} -> ${checks.categoryProposed}", expected "Uncategorized -> Groceries"`,
    );
  }

  const account = rowFor(resolved, "Account");
  checks.accountValue = account?.cells.at(-1)?.text ?? null;
  if (checks.accountValue !== "Capitec") {
    failure(`Account row read "${checks.accountValue}", expected "Capitec"`);
  }

  // The id is not gone, it is behind the label: every labelled cell keeps it.
  checks.labelledCells = resolved.rows
    .flatMap((row) => row.cells.map((cell) => ({ field: row.field, ...cell })))
    .filter((cell) => cell.title !== null);
  checks.labelledCellTitles = checks.labelledCells.map((cell) => cell.title);
  for (const id of [fixture.accountId, fixture.groceriesId]) {
    if (!checks.labelledCellTitles.includes(id)) failure(`no cell keeps ${id} in its tooltip`);
  }

  // Nothing readable is an id.
  checks.readableHoldsNoShortId = !SHORT_ID.test(resolved.readable);
  checks.readableHoldsNoSlugId = !SLUG_ID.test(resolved.readable);
  if (!checks.readableHoldsNoShortId) {
    failure(`readable text still holds a truncated id: ${resolved.readable.slice(0, 240)}`);
  }
  if (!checks.readableHoldsNoSlugId) {
    failure(`readable text still holds a slug id: ${resolved.readable.slice(0, 240)}`);
  }
  checks.readable = resolved.readable;

  // The collapsed exact payload is untouched and still carries the id the vault
  // will store, so the operator can always get back to the real value.
  let exact = null;
  try {
    exact = resolved.exactPayload ? JSON.parse(resolved.exactPayload) : null;
  } catch {
    failure("the exact proposal block did not parse as JSON");
  }
  checks.exactPayloadKeptId = resolved.exactPayload?.includes(fixture.groceriesId) ?? false;
  checks.exactPayloadUnchanged = JSON.stringify(exact) === JSON.stringify(fixture.resolved);
  if (!checks.exactPayloadKeptId) failure("the exact proposal dropped the relation id");
  if (!checks.exactPayloadUnchanged) failure("the card rewrote the body it was handed");

  // ── a page: every block names the database and columns it is bound to ─────
  const pageRaw = await render(
    win,
    targets.page.target,
    targets.page.raw,
    null,
    SAMPLE_BLOCKS,
    "page (as filed)",
  );
  checks.pageRaw = pageRaw.blocks.map((block) => block.detail);
  checks.pageRawShowsShortId = SHORT_ID.test(pageRaw.readable);
  if (!checks.pageRawShowsShortId) {
    failure("the page as filed no longer shows a column id — the before state is gone");
  }

  const page = await render(
    win,
    targets.page.target,
    targets.page.resolved,
    null,
    SAMPLE_BLOCKS,
    "page (as read)",
  );
  checks.pageBlocks = page.blocks;
  const wantPage = [
    { kind: "Table", detail: "Transactions", title: targets.page.ids.databaseId },
    { kind: "Metric", detail: "Sum · Mileage", title: targets.page.ids.mileageColumnId },
    { kind: "Chart", detail: "Line · Distance", title: targets.page.ids.distanceColumnId },
    { kind: "Scenario", detail: "Scenario 1", title: targets.page.ids.assumptionSetId },
    { kind: "Note", detail: "Top spend this month.", title: null },
  ];
  wantPage.forEach((want, index) => {
    const got = page.blocks[index];
    if (!got) {
      failure(`the page card rendered ${page.blocks.length} blocks, expected one per block`);
      return;
    }
    if (got.kind !== want.kind || got.detail !== want.detail) {
      failure(
        `page block ${index} read "${got.kind} ${got.detail}", expected "${want.kind} ${want.detail}"`,
      );
    }
    if (got.title !== want.title) {
      failure(
        `page block ${index} tooltip is ${JSON.stringify(got.title)}, expected ${JSON.stringify(want.title)}`,
      );
    }
  });
  checks.pageReadableHoldsNoShortId = !SHORT_ID.test(page.readable);
  if (!checks.pageReadableHoldsNoShortId) {
    failure(`the page card still shows a column id: ${page.readable.slice(0, 240)}`);
  }
  checks.pageExactPayloadUnchanged =
    JSON.stringify(page.exactPayload ? JSON.parse(page.exactPayload) : null) ===
    JSON.stringify(targets.page.resolved);
  if (!checks.pageExactPayloadUnchanged) failure("the page card rewrote the body it was handed");

  // ── a mapping: the database and every mapped column by name ──────────────
  const mappingRaw = await render(
    win,
    targets.mapping.target,
    targets.mapping.raw,
    null,
    SAMPLE_MAPPING,
    "mapping (as filed)",
  );
  checks.mappingRawLead = mappingRaw.lead;
  checks.mappingRawShowsShortId = SHORT_ID.test(mappingRaw.readable);
  if (!checks.mappingRawShowsShortId) {
    failure("the mapping as filed no longer shows a column id — the before state is gone");
  }

  const mapping = await render(
    win,
    targets.mapping.target,
    targets.mapping.resolved,
    null,
    SAMPLE_MAPPING,
    "mapping (as read)",
  );
  checks.mappingRows = mapping.rows;
  checks.mappingLead = mapping.lead;
  if (!mapping.lead.startsWith("Map incoming columns onto Transactions.")) {
    failure(`the mapping lead read "${mapping.lead}", expected the database name`);
  }
  const wantColumns = ["Date", "Mileage", "Unmapped"];
  const gotColumns = mapping.rows.map((row) => row.column);
  if (JSON.stringify(gotColumns) !== JSON.stringify(wantColumns)) {
    failure(`mapped columns read ${JSON.stringify(gotColumns)}, expected ${JSON.stringify(wantColumns)}`);
  }
  const odometer = mapping.rows.find((row) => row.source === "Odometer");
  if (odometer?.columnTitle !== targets.page.ids.mileageColumnId) {
    failure(
      `the mapped column tooltip is ${JSON.stringify(odometer?.columnTitle)}, expected the raw column id`,
    );
  }
  checks.mappingReadableHoldsNoShortId = !SHORT_ID.test(mapping.readable);
  if (!checks.mappingReadableHoldsNoShortId) {
    failure(`the mapping card still shows a column id: ${mapping.readable.slice(0, 240)}`);
  }
  checks.mappingExactPayloadUnchanged =
    JSON.stringify(mapping.exactPayload ? JSON.parse(mapping.exactPayload) : null) ===
    JSON.stringify(targets.mapping.resolved);
  if (!checks.mappingExactPayloadUnchanged) {
    failure("the mapping card rewrote the body it was handed");
  }

  checks.inboxWidth = resolved.inboxWidth;

  // ── a batch insert: one lead, then one after-only table per row ───────────
  // As filed, each row's relation cell is the row id the write payload carries:
  // three readable tables, but an id where the operator needs a name. Kept as the
  // before state, exactly as the row card's is.
  const batchRaw = await render(
    win,
    batch.target,
    batch.body,
    null,
    SAMPLE_BATCH,
    "batch (as filed)",
  );
  checks.batchLead = batchRaw.lead;
  const wantBatchLead = `Insert ${batch.body.rows.length} rows into ${batch.body.databaseName}.`;
  if (batchRaw.lead !== wantBatchLead) {
    failure(`the batch lead read "${batchRaw.lead}", expected "${wantBatchLead}"`);
  }
  // One table per row, titled by that row's label: the label minted at propose
  // time, or `Row n` when the row carried none.
  const wantBatchLeads = batch.body.rows.map(
    (row, index) => `${row.rowLabel ?? `Row ${index + 1}`}.`,
  );
  checks.batchLeads = batchRaw.sections.map((section) => section.lead);
  if (JSON.stringify(checks.batchLeads) !== JSON.stringify(wantBatchLeads)) {
    failure(
      `the batch tables read ${JSON.stringify(checks.batchLeads)}, expected ${JSON.stringify(wantBatchLeads)}`,
    );
  }
  checks.batchBeforeCells = batchRaw.sections.map((section) => section.hasBefore);
  if (checks.batchBeforeCells.some(Boolean)) {
    failure("an after-only card printed a value the insert did not replace");
  }
  // A cell the row does not carry is not a field: rows 2 and 3 have an empty
  // `notes` / `source_file`, and neither may read as an empty field.
  checks.batchFields = batchRaw.sections.map((section) => section.rows.map((row) => row.field));
  const strayField = checks.batchFields
    .flat()
    .find((field) => field === "Notes" || field === "Source file");
  if (strayField) failure(`a batch table lists "${strayField}", a cell the row does not carry`);

  checks.batchRawIdOnScreen = SHORT_ID.test(batchRaw.readable);
  if (!checks.batchRawIdOnScreen) {
    failure("the batch body as filed no longer shows a relation id — the before state is gone");
  }
  checks.batchExactPayloadUnchanged =
    JSON.stringify(batchRaw.exactPayload ? JSON.parse(batchRaw.exactPayload) : null) ===
    JSON.stringify(batch.body);
  if (!checks.batchExactPayloadUnchanged) failure("the batch card rewrote the body it was handed");

  // ── as read: every row's relation cells name the row they point at ────────
  const batchResolved = await render(
    win,
    batch.target,
    batch.resolved,
    null,
    SAMPLE_BATCH,
    "batch (as read)",
  );
  checks.batchResolvedRelations = batchResolved.sections
    .flatMap((section) =>
      section.rows.filter((row) => row.field === "Account" || row.field === "Category"),
    )
    .flatMap((row) => row.cells.map((cell) => ({ field: row.field, text: cell.text, title: cell.title })));
  const unlabelled = checks.batchResolvedRelations.filter(
    (cell) => cell.text !== "Capitec" && cell.text !== "Groceries",
  );
  if (unlabelled.length > 0) {
    failure(
      `a batch relation cell still reads as an id: ${unlabelled.map((cell) => `${cell.field}=${cell.text}`).join(", ")}`,
    );
  }
  // The id is not gone, it is behind the name: every labelled cell keeps it.
  for (const id of [batch.accountId, batch.groceriesId]) {
    if (!checks.batchResolvedRelations.some((cell) => cell.title === id)) {
      failure(`no batch cell keeps ${id} in its tooltip`);
    }
  }
  checks.batchReadableHoldsNoShortId = !SHORT_ID.test(batchResolved.readable);
  if (!checks.batchReadableHoldsNoShortId) {
    failure(`the batch card as read still shows an id: ${batchResolved.readable.slice(0, 240)}`);
  }
  checks.batchResolvedExactPayloadUnchanged =
    JSON.stringify(batchResolved.exactPayload ? JSON.parse(batchResolved.exactPayload) : null) ===
    JSON.stringify(batch.resolved);
  if (!checks.batchResolvedExactPayloadUnchanged) {
    failure("the batch card rewrote the body it was handed");
  }

  // ── an operator database: the Field label is a uuid column id ────────────
  // The finance kit's column ids are words ("amount", "category"), so the table
  // above never showed this defect. Every column added through add_column mints
  // a uuid, and the cell map key — the Field label — is that uuid.
  const customRaw = await render(
    win,
    custom.target,
    custom.raw,
    custom.raw.previousCells,
    SAMPLE,
    "custom row (as filed)",
  );
  checks.customRawFields = customRaw.rows.map((row) => row.field);
  checks.customRawShowsShortId = customRaw.rows.some((row) => SHORT_ID.test(row.field));
  if (!checks.customRawShowsShortId) {
    failure("the operator database as filed no longer shows a field id — the before state is gone");
  }

  const customResolved = await render(
    win,
    custom.target,
    custom.resolved,
    custom.resolved.previousCells,
    SAMPLE,
    "custom row (as read)",
  );
  checks.customFieldNames = customResolved.rows.map((row) => row.field);
  checks.customFieldTitles = customResolved.rows.map((row) => row.fieldTitle);
  const wantCustomFields = ["Bottle", "Volume", "Opened On"];
  // A diff card prints the changed rows first and the unchanged ones under a
  // disclosure, so the field order is the card's, not the payload's. The claim
  // is which fields are named, not the order they were printed in.
  if (
    JSON.stringify([...checks.customFieldNames].sort()) !==
    JSON.stringify([...wantCustomFields].sort())
  ) {
    failure(
      `the operator database fields read ${JSON.stringify(checks.customFieldNames)}, expected ${JSON.stringify(wantCustomFields)}`,
    );
  }
  // The ids are not gone, they are the field label's tooltip, so the operator
  // can still check the proposal against the column the vault will write.
  const wantCustomIds = {
    Bottle: custom.ids.bottle,
    Volume: custom.ids.volume,
    "Opened On": custom.ids.opened,
  };
  const customTitles = Object.fromEntries(
    customResolved.rows.map((row) => [row.field, row.fieldTitle]),
  );
  if (!sameNameMap(customTitles, wantCustomIds)) {
    failure(
      `the operator database field tooltips are ${JSON.stringify(customTitles)}, expected ${JSON.stringify(wantCustomIds)}`,
    );
  }
  checks.customReadableHoldsNoShortId = !SHORT_ID.test(customResolved.readable);
  if (!checks.customReadableHoldsNoShortId) {
    failure(`the operator database card still shows a field id: ${customResolved.readable.slice(0, 240)}`);
  }
  checks.customExactPayloadUnchanged =
    JSON.stringify(
      customResolved.exactPayload ? JSON.parse(customResolved.exactPayload) : null,
    ) === JSON.stringify(custom.resolved);
  if (!checks.customExactPayloadUnchanged) {
    failure("the operator database card rewrote the body it was handed");
  }

  const customBatchRaw = await render(
    win,
    custom.batch.target,
    custom.batch.body,
    null,
    SAMPLE_BATCH,
    "custom batch (as filed)",
  );
  checks.customBatchRawFields = customBatchRaw.sections.flatMap((section) =>
    section.rows.map((row) => row.field),
  );
  checks.customBatchRawShowsShortId = checks.customBatchRawFields.some((field) =>
    SHORT_ID.test(field),
  );
  if (!checks.customBatchRawShowsShortId) {
    failure("the operator batch as filed no longer shows a field id — the before state is gone");
  }

  const customBatch = await render(
    win,
    custom.batch.target,
    custom.batch.resolved,
    null,
    SAMPLE_BATCH,
    "custom batch (as read)",
  );
  checks.customBatchFields = customBatch.sections.map((section) =>
    section.rows.map((row) => row.field),
  );
  checks.customBatchFieldTitles = customBatch.sections.map((section) =>
    section.rows.map((row) => row.fieldTitle),
  );
  customBatch.sections.forEach((section, index) => {
    if (JSON.stringify(section.rows.map((row) => row.field)) !== JSON.stringify(wantCustomFields)) {
      failure(
        `custom batch row ${index + 1} fields read ${JSON.stringify(section.rows.map((row) => row.field))}, expected ${JSON.stringify(wantCustomFields)}`,
      );
    }
    const titles = Object.fromEntries(
      section.rows.map((row) => [row.field, row.fieldTitle]),
    );
    if (!sameNameMap(titles, wantCustomIds)) {
      failure(`custom batch row ${index + 1} field tooltips do not hold the raw column ids`);
    }
  });
  checks.customBatchReadableHoldsNoShortId = !SHORT_ID.test(customBatch.readable);
  if (!checks.customBatchReadableHoldsNoShortId) {
    failure(`the operator batch card still shows a field id: ${customBatch.readable.slice(0, 240)}`);
  }
  checks.customBatchExactPayloadUnchanged =
    JSON.stringify(
      customBatch.exactPayload ? JSON.parse(customBatch.exactPayload) : null,
    ) === JSON.stringify(custom.batch.resolved);
  if (!checks.customBatchExactPayloadUnchanged) {
    failure("the operator batch card rewrote the body it was handed");
  }

  // ── a dashboard view: Measure and Group by name columns too ──────────────
  const viewRaw = await render(
    win,
    view.target,
    view.raw,
    null,
    SAMPLE_VIEW,
    "view (as filed)",
  );
  checks.viewRawFields = viewRaw.fields;
  checks.viewRawShowsShortId = SHORT_ID.test(viewRaw.readable);
  if (!checks.viewRawShowsShortId) {
    failure("the view as filed no longer shows a column id — the before state is gone");
  }

  const viewResolved = await render(
    win,
    view.target,
    view.resolved,
    null,
    SAMPLE_VIEW,
    "view (as read)",
  );
  checks.viewFields = viewResolved.fields;
  const viewField = (label) => viewResolved.fields.find((field) => field.label === label)?.value;
  checks.viewMeasure = viewField("Measure") ?? null;
  checks.viewGroupBy = viewField("Group by") ?? null;
  if (checks.viewMeasure !== "sum of Volume") {
    failure(`the view's Measure read ${JSON.stringify(checks.viewMeasure)}, expected "sum of Volume"`);
  }
  if (checks.viewGroupBy !== "Bottle") {
    failure(`the view's Group by read ${JSON.stringify(checks.viewGroupBy)}, expected "Bottle"`);
  }
  checks.viewReadableHoldsNoShortId = !SHORT_ID.test(viewResolved.readable);
  if (!checks.viewReadableHoldsNoShortId) {
    failure(`the view card still shows a column id: ${viewResolved.readable.slice(0, 240)}`);
  }
  checks.viewExactPayloadUnchanged =
    JSON.stringify(viewResolved.exactPayload ? JSON.parse(viewResolved.exactPayload) : null) ===
    JSON.stringify(view.resolved);
  if (!checks.viewExactPayloadUnchanged) failure("the view card rewrote the body it was handed");

  // ── a library note re-tagged: the card names both lists ──────────────────
  // Last on purpose: the rig screenshots whatever it rendered most recently, and
  // this is the state the artifact exists to show.
  const libraryDomainsCard = await render(
    win,
    libraryDomains.target,
    libraryDomains.body,
    libraryDomains.previousBody,
    SAMPLE_DOMAIN,
    "library note (domain change)",
    {
      previous: libraryDomains.previousDomainSlugs,
      proposed: libraryDomains.proposedDomainSlugs,
      names: libraryDomains.domainNames,
    },
  );
  checks.libraryDomainLine = libraryDomainsCard.domainLine;
  checks.libraryDomainPaneLabels = libraryDomainsCard.paneLabels;
  checks.libraryDomainShowsCurrentBody = /spreadsheet/.test(libraryDomainsCard.current ?? "");
  checks.libraryDomainShowsProposedBody = /Ledger note/.test(libraryDomainsCard.proposed ?? "");
  checks.libraryDomainHasNoPayload = !libraryDomainsCard.hasExactProposal;
  const wantDomain = libraryDomains.expected;
  if (!libraryDomainsCard.domainLine) {
    failure("the library note card has no domain line");
  } else if (
    libraryDomainsCard.domainLine.label !== wantDomain.label ||
    libraryDomainsCard.domainLine.from !== wantDomain.from ||
    libraryDomainsCard.domainLine.to !== wantDomain.to
  ) {
    failure(
      `the domain line reads ${JSON.stringify(libraryDomainsCard.domainLine)}, ` +
        `expected ${JSON.stringify(wantDomain)}`,
    );
  }
  if (JSON.stringify(libraryDomainsCard.paneLabels) !== JSON.stringify(wantDomain.paneLabels)) {
    failure(
      `the prose panes read ${JSON.stringify(libraryDomainsCard.paneLabels)}, ` +
        `expected ${JSON.stringify(wantDomain.paneLabels)}`,
    );
  }
  if (!checks.libraryDomainShowsProposedBody) {
    failure("the domain card no longer shows the proposed note body");
  }
  if (!checks.libraryDomainShowsCurrentBody) {
    failure("the domain card no longer shows the current note body");
  }
  if (!checks.libraryDomainHasNoPayload) {
    failure("a prose note card grew an exact-proposal payload");
  }

  // ── a project's Notes: the change is the lines, not two columns ──────────
  // Last on purpose: the rig screenshots whatever it rendered most recently, and
  // this is the card the complaint came from — a long body whose one paragraph
  // was reworded, which the Field/Now/Proposed table made the reader diff by eye.
  const notes = await render(
    win,
    projectNotes.target,
    projectNotes.body,
    projectNotes.previous,
    SAMPLE_DIFF,
    "project notes",
  );
  checks.notesLead = notes.lead;
  checks.notesHasDiff = notes.hasDiff;
  checks.notesField = notes.field;
  checks.notesStat = notes.stat;
  checks.notesAddLines = notes.addLines;
  checks.notesDelLines = notes.delLines;
  checks.notesInserted = notes.inserted;
  checks.notesGaps = notes.gaps;
  checks.notesUnchanged = notes.unchangedSummary;
  checks.notesHadTable = notes.hasTable;
  checks.notesHeaders = notes.headers;

  // The one line says what the change does: the field that moved and how far.
  if (!/^Update this project\. Notes: 1 line added, 1 removed; Progress: 35% → 40%\.$/.test(notes.lead)) {
    failure(`the notes lead read ${JSON.stringify(notes.lead)}, expected the field and its edit`);
  }
  if (!notes.hasDiff) failure("a long Notes body is not drawn as a diff");
  if (notes.field !== "Notes") {
    failure(`the diff is labelled ${JSON.stringify(notes.field)}, expected "Notes"`);
  }
  if (notes.stat !== "+1−1") {
    failure(`the diff counts read ${JSON.stringify(notes.stat)}, expected "+1 −1"`);
  }
  // The paragraph that moved is one line out and one line in, and the words that
  // actually moved are marked inside it — the whole point of a diff over columns.
  if (notes.delLines.length !== 1 || notes.addLines.length !== 1) {
    failure(
      `the diff drew ${notes.delLines.length} removals and ${notes.addLines.length} additions, expected one of each`,
    );
  }
  if (!notes.delLines.some((line) => line.includes("filling so it becomes"))) {
    failure(`the removed line does not read the old paragraph: ${JSON.stringify(notes.delLines)}`);
  }
  if (!notes.addLines.some((line) => line.includes("filling LifeQuest so it becomes"))) {
    failure(`the added line does not read the new paragraph: ${JSON.stringify(notes.addLines)}`);
  }
  if (JSON.stringify(notes.inserted.map((text) => text.trim())) !== JSON.stringify(["LifeQuest"])) {
    failure(
      `the words marked inserted read ${JSON.stringify(notes.inserted)}, expected the one clause that moved`,
    );
  }
  // Prose the proposal did not touch is folded away, and the field that did not
  // move is not drawn as a change.
  if (!notes.gaps.some((gap) => /unchanged lines?$/.test(gap))) {
    failure(`the diff folded nothing away: ${JSON.stringify(notes.gaps)}`);
  }
  if (notes.unchangedSummary !== "1 unchanged field") {
    failure(`the unchanged disclosure reads ${JSON.stringify(notes.unchangedSummary)}, expected one field`);
  }
  if (notes.hasTable || notes.headers.length > 0) {
    failure(`the card still draws a ${JSON.stringify(notes.headers)} table`);
  }

  checks.consoleErrors = consoleErrors;

  const report = {
    pass: errors.length === 0,
    failures: errors,
    fixture: [
      "fixtures/decision-row.json",
      "fixtures/decision-page-mapping.json",
      "fixtures/decision-batch.json",
      "fixtures/decision-custom-fields.json",
      "fixtures/decision-view.json",
      "fixtures/decision-library-domains.json",
      "fixtures/decision-project-notes.json",
    ],
    viewport: resolved.viewport,
    checks,
    raw,
    resolved,
    pageRaw,
    page,
    mappingRaw,
    mapping,
    batchRaw,
    batchResolved,
    customRaw,
    customResolved,
    customBatchRaw,
    customBatch,
    viewRaw,
    viewResolved,
    libraryDomains: libraryDomainsCard,
    projectNotes: notes,
  };

  fs.mkdirSync(artifactsDir, { recursive: true });
  fs.writeFileSync(
    path.join(artifactsDir, "decision-body.json"),
    `${JSON.stringify(report, null, 2)}\n`,
  );
  // The commit waited on is React's, not the compositor's: capturing straight
  // after it can photograph the previous card. The artifact must show the state
  // the run ends on — the Notes diff — so let it paint first.
  await new Promise((resolve) => setTimeout(resolve, 250));
  const image = await win.webContents.capturePage();
  fs.writeFileSync(path.join(artifactsDir, "decision-body.png"), image.toPNG());

  const rawCategoryRow = rowFor(raw, "Category");
  const table = resolved.rows
    .map((row) => `  ${row.field.padEnd(18)} ${row.cells.map((cell) => cell.text).join("  |  ")}`)
    .join("\n");
  const blockLine = (blocks) =>
    blocks.map((block) => `${block.kind}: ${block.detail}`).join(" | ");
  console.log(
    `inbox ${resolved.inboxWidth}px  rows ${resolved.rows.length}  changed ${resolved.changedRows}`,
  );
  console.log(`as filed:  ${rawCategoryRow?.cells.map((cell) => cell.text).join("  |  ")}`);
  console.log(`as read:\n${table}`);
  console.log(`page  as filed:  ${blockLine(pageRaw.blocks)}`);
  console.log(`page  as read:   ${blockLine(page.blocks)}`);
  console.log(`map   as filed:  ${mappingRaw.lead}  [${mappingRaw.rows.map((r) => r.column).join(", ")}]`);
  console.log(`map   as read:   ${mapping.lead}  [${mapping.rows.map((r) => r.column).join(", ")}]`);
  console.log(`batch as filed: ${batchRaw.lead}  [${checks.batchLeads.join(", ")}]`);
  console.log(
    `batch as read:  [${checks.batchResolvedRelations.map((cell) => `${cell.field}=${cell.text}`).join("  |  ")}]`,
  );
  console.log(`fields as filed: ${JSON.stringify(checks.customRawFields)}`);
  console.log(`fields as read:  ${JSON.stringify(checks.customFieldNames)}`);
  console.log(`batch fields as filed: ${JSON.stringify(checks.customBatchRawFields)}`);
  console.log(`batch fields as read:  ${JSON.stringify(checks.customBatchFields)}`);
  console.log(`view as filed:  ${viewRaw.fields.map((f) => `${f.label}=${f.value}`).join("  |  ")}`);
  console.log(`view as read:   ${viewResolved.fields.map((f) => `${f.label}=${f.value}`).join("  |  ")}`);
  console.log(
    `library domains: ${JSON.stringify(libraryDomainsCard.domainLine)}  panes ${JSON.stringify(
      libraryDomainsCard.paneLabels,
    )}`,
  );
  console.log(`failures: ${errors.length === 0 ? "none" : errors.join("; ")}`);

  win.destroy();
  app.exit(errors.length === 0 ? 0 : 1);
}

app.whenReady()
  .then(main)
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });

setTimeout(() => {
  console.error("decision-body rig timed out");
  app.exit(1);
}, 90_000);
