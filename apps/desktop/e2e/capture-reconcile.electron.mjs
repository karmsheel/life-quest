/**
 * E2E rig for the Manual captures inbox & one-to-one statement reconciliation.
 *
 * Drives the real `packages/vault-core` engine against real vaults on disk and
 * renders the shipped `DatabasePage` on `/data/financial/finance:manual-captures`
 * in Electron, writing:
 *   - `apps/desktop/e2e/artifacts/capture-reconcile.json`
 *   - `.scratch/capture-reconcile.json`
 *   - `.scratch/capture-reconcile.png` (and `apps/desktop/e2e/artifacts/capture-reconcile.png`)
 */
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import { app, BrowserWindow, nativeTheme } from "electron";
import { build } from "esbuild";

app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..", "..", "..");
const artifactsDir = path.join(here, "artifacts");
const scratchDir = path.join(repoRoot, ".scratch");
const userDataDir = path.join(artifactsDir, "userdata", "capture-reconcile");
fs.mkdirSync(userDataDir, { recursive: true });
fs.mkdirSync(scratchDir, { recursive: true });
app.setPath("userData", userDataDir);

const BUNDLE = path.join(artifactsDir, ".capture-reconcile.bundle.mjs");
const DEV_SERVER = process.env.VITE_DEV_SERVER_URL ?? "http://127.0.0.1:5173";

const stamp = `${process.pid}-${Date.now().toString(36)}`;
const VAULT = path.join(userDataDir, `vault-${stamp}`);
const UPGRADE_VAULT = path.join(userDataDir, `vault-upgrade-${stamp}`);

const failures = [];
const scenarios = [];
const check = (name, condition, detail) => {
  scenarios.push({ name, pass: Boolean(condition), detail: detail ?? null });
  if (!condition) failures.push(`${name}: ${detail}`);
  return Boolean(condition);
};

async function must(label, promise) {
  const res = await promise;
  if (!res || res.ok !== true) {
    throw new Error(`${label}: ${res && res.error ? res.error : JSON.stringify(res)}`);
  }
  return res.value;
}

async function loadModules() {
  await build({
    stdin: {
      contents: `export * from ${JSON.stringify(path.join(repoRoot, "packages/vault-core/src/index.ts"))};`,
      resolveDir: repoRoot,
      sourcefile: "capture-reconcile.entry.ts",
      loader: "ts",
    },
    outfile: BUNDLE,
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node20",
    external: ["electron"],
    banner: {
      js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);",
    },
    logLevel: "silent",
  });
  return import(pathToFileURL(BUNDLE).href);
}

async function makeFinanceVault(mod, dir, name) {
  fs.mkdirSync(dir, { recursive: true });
  await must("createVault", mod.createVault(dir, name));
  await must("unlockDomain", mod.unlockDomain(dir, mod.FINANCE_DOMAIN_SLUG));
  const installed = await must("installFinanceKit", mod.installFinanceKit(dir, mod.USER_ACTOR));
  if (!installed.applied) throw new Error("installFinanceKit did not apply");
  await must(
    "seed account",
    mod.upsertRow(dir, mod.FINANCE_DOMAIN_SLUG, mod.FINANCE_DB_IDS.accounts, {
      id: "acct-cheque",
      cells: {
        name: "Cheque",
        type: "checking",
        currency: "ZAR",
        opening_balance: 5000,
        opening_as_of: "2026-09-01",
      },
    }),
  );
  for (const [id, catName] of [
    ["cat-food", "Food"],
    ["cat-fuel", "Fuel"],
    ["cat-groceries", "Groceries"],
  ]) {
    await must(
      `seed category ${catName}`,
      mod.upsertRow(dir, mod.FINANCE_DOMAIN_SLUG, mod.FINANCE_DB_IDS.categories, {
        id,
        cells: { name: catName },
      }),
    );
  }
  return dir;
}

async function importCsvStatement(mod, root, name, csvText) {
  const bytes = new TextEncoder().encode(csvText);
  const first = await must(
    `ingestFile ${name}`,
    mod.ingestFile(root, mod.FINANCE_DOMAIN_SLUG, {
      databaseId: mod.FINANCE_DB_IDS.transactions,
      bytes,
      mime: "text/csv",
      name,
      actor: mod.USER_ACTOR,
    }),
  );
  if (first.kind === "needs-mapping") {
    await must(
      "approve mapping decision",
      mod.resolveDecision(root, first.decision.id, "approved"),
    );
    const second = await must(
      `ingestFile retry ${name}`,
      mod.ingestFile(root, mod.FINANCE_DOMAIN_SLUG, {
        databaseId: mod.FINANCE_DB_IDS.transactions,
        bytes,
        mime: "text/csv",
        name,
        actor: mod.USER_ACTOR,
      }),
    );
    if (second.kind !== "staged") {
      throw new Error(`Expected staged batch after mapping approval, got ${second.kind}`);
    }
    return must(
      `acceptIngestRows ${name}`,
      mod.acceptIngestRows(root, mod.FINANCE_DOMAIN_SLUG, second.batch.id, undefined, mod.USER_ACTOR),
    );
  }
  return must(
    `acceptIngestRows ${name}`,
    mod.acceptIngestRows(root, mod.FINANCE_DOMAIN_SLUG, first.batch.id, undefined, mod.USER_ACTOR),
  );
}

async function waitFor(win, expression, label, timeoutMs = 15_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const ok = await win.webContents.executeJavaScript(expression, true);
    if (ok) return;
    await new Promise((r) => setTimeout(r, 80));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

async function uiLeg({ meta, rowsBefore, rowsAfter, databases, reconcileResult }) {
  const url = `${DEV_SERVER}/e2e/capture-reconcile.html`;
  // Probe dev server first
  const probe = await fetch(url).catch(() => null);
  if (!probe || !probe.ok) {
    check(
      "ui renders Manual captures and runs reconcile",
      false,
      `dev server not serving ${url} (status ${probe?.status ?? "unreachable"})`,
    );
    return null;
  }

  nativeTheme.themeSource = "dark";
  const win = new BrowserWindow({
    width: 1360,
    height: 820,
    show: false,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
    },
  });

  try {
    await win.loadURL(url);
    await waitFor(
      win,
      `typeof window.__CAPTURE_RECONCILE_MOUNT__ === "function"`,
      "harness mount function",
    );
    await win.webContents.executeJavaScript(
      `window.__CAPTURE_RECONCILE_MOUNT__(${JSON.stringify({
        meta,
        rows: rowsBefore,
        databases,
        reconcileResult,
        rowsAfterReconcile: rowsAfter,
      })})`,
      true,
    );
    await waitFor(
      win,
      `Boolean(document.querySelector('[data-testid="db-reconcile-captures"]')) && document.querySelectorAll('tbody tr[data-row-id]').length === ${rowsBefore.length}`,
      "Manual captures sheet to render rows and Reconcile button",
    );

    const beforeText = await win.webContents.executeJavaScript("document.body.innerText", true);
    await win.webContents.executeJavaScript(
      `document.querySelector('[data-testid="db-reconcile-captures"]').click()`,
      true,
    );
    await waitFor(
      win,
      `Boolean(document.querySelector('[data-testid="db-reconcile-notice"]'))`,
      "reconcile notice after clicking Reconcile",
    );
    // Scroll the sheet right so source, recon_status, matched_amount, recon_note
    // and reconciled_on are all visible in the proof screenshot, then wait two
    // frames so the compositor commits both the banner and the updated cells.
    await win.webContents.executeJavaScript(
      `new Promise((resolve) => {
        const scroller = document.querySelector(".db-sheet__scroll");
        if (scroller) scroller.scrollLeft = 480;
        requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)));
      })`,
      true,
    );
    await new Promise((r) => setTimeout(r, 150));

    const notice = await win.webContents.executeJavaScript(
      `document.querySelector('[data-testid="db-reconcile-notice"]')?.textContent ?? ""`,
      true,
    );
    const afterText = await win.webContents.executeJavaScript("document.body.innerText", true);

    const image = await win.webContents.capturePage();
    const png = image.toPNG();
    const artifactPng = path.join(artifactsDir, "capture-reconcile.png");
    const scratchPng = path.join(scratchDir, "capture-reconcile.png");
    fs.writeFileSync(artifactPng, png);
    fs.writeFileSync(scratchPng, png);

    check(
      "ui renders Manual captures and runs reconcile",
      beforeText.includes("Manual captures") &&
        beforeText.includes("unreconciled") &&
        afterText.includes("matched") &&
        notice.includes("Matched") &&
        png.byteLength > 5_000,
      `notice=${JSON.stringify(notice)} / png=${png.byteLength}B`,
    );
    return { artifactPng, scratchPng, notice };
  } finally {
    if (!win.isDestroyed()) win.destroy();
  }
}

async function run() {
  const mod = await loadModules();
  const root = await makeFinanceVault(mod, VAULT, "Capture Reconcile");

  // 1 — Schema on Finance kit install
  const manualDb = await must(
    "getDatabase manualCaptures",
    mod.getDatabase(root, mod.FINANCE_DOMAIN_SLUG, mod.FINANCE_DB_IDS.manualCaptures),
  );
  const expectedCols = [
    "date",
    "amount",
    "payee",
    "description",
    "category",
    "source",
    "logged_on",
    "recon_status",
    "matched_transaction",
    "matched_amount",
    "recon_note",
    "reconciled_on",
  ];
  const colIds = new Set(manualDb.columns.map((c) => c.id));
  const missingCols = expectedCols.filter((c) => !colIds.has(c));
  check(
    "Manual captures schema installed with all required columns",
    manualDb.name === "Manual captures" && missingCols.length === 0,
    `name=${manualDb.name} missing=${JSON.stringify(missingCols)}`,
  );

  // 2 — Upgraded vault migration adds Manual captures without a Decision
  const upgradeRoot = await makeFinanceVault(mod, UPGRADE_VAULT, "Upgrade Vault");
  const regPath = path.join(upgradeRoot, "domains", "financial", "data", "registry.json");
  const reg = JSON.parse(fs.readFileSync(regPath, "utf8"));
  reg.databases = reg.databases.filter((d) => d.id !== mod.FINANCE_DB_IDS.manualCaptures);
  fs.writeFileSync(regPath, `${JSON.stringify(reg, null, 2)}\n`);
  const ensured = await must("ensureManualCapturesDatabase", mod.ensureManualCapturesDatabase(upgradeRoot));
  const upgradedDb = await mod.getDatabase(upgradeRoot, mod.FINANCE_DOMAIN_SLUG, mod.FINANCE_DB_IDS.manualCaptures);
  const upgradeDecisions = await must("listDecisions upgrade", mod.listDecisions(upgradeRoot));
  check(
    "ensureManualCapturesDatabase migrates existing finance vaults without a Decision",
    ensured.ensured === true && ensured.created === true && upgradedDb.ok === true && upgradeDecisions.length === 0,
    `ensured=${JSON.stringify(ensured)} dbOk=${upgradedDb.ok} decisions=${upgradeDecisions.length}`,
  );

  // 3 — Phone draft posted through post_phone_draft writes to Manual captures, not ledger, no Decision
  const phoneDraftId = randomUUID();
  await must(
    "queuePhoneDraft",
    mod.queuePhoneDraft(
      root,
      {
        clientId: phoneDraftId,
        deviceId: "dev-1",
        deviceName: "iPhone",
        text: "R95 breakfast at Wimpy",
        captureDate: "2026-10-01",
        capturedAt: "2026-10-01T08:15:00.000Z",
      },
      "2026-10-01T08:15:00.000Z",
    ),
  );
  // Queue a draft from a realistic recent date? Note queuePhoneDraft clamps captureDate to ±7d of serverNow!
  // Passing serverNow="2026-10-01T08:15:00.000Z" keeps captureDate="2026-10-01" unclamped.
  const phonePosted = await mod.executePhoneTool(root, mod.COMPANION_ACTOR, "post_phone_draft", {
    clientId: phoneDraftId,
  });
  const phoneRow = await must(
    "getRow phone capture",
    mod.getRow(root, mod.FINANCE_DOMAIN_SLUG, mod.FINANCE_DB_IDS.manualCaptures, phonePosted.rowId),
  );
  const txnsAfterPhone = await must(
    "listRows txns after phone",
    mod.listRows(root, mod.FINANCE_DOMAIN_SLUG, mod.FINANCE_DB_IDS.transactions),
  );
  const decisionsAfterPhone = await must("listDecisions after phone", mod.listDecisions(root));
  check(
    "post_phone_draft writes Manual captures with source phone and nothing in ledger or Decisions",
    phonePosted.posted === true &&
      phoneRow.cells.source === "phone" &&
      phoneRow.cells.recon_status === "unreconciled" &&
      phoneRow.cells.date === "2026-10-01" &&
      phoneRow.cells.amount === -95 &&
      phoneRow.cells.matched_transaction === null &&
      phoneRow.cells.matched_amount === null &&
      phoneRow.cells.reconciled_on === null &&
      txnsAfterPhone.length === 0 &&
      decisionsAfterPhone.length === 0,
    `row=${JSON.stringify(phoneRow.cells)} txns=${txnsAfterPhone.length} decisions=${decisionsAfterPhone.length}`,
  );

  // 4 — Chat captures via capture_transaction write to Manual captures with source chat, no ledger, no Decision
  const chatBreakfast = await mod.executeCaptureTool(root, mod.COMPANION_ACTOR, "capture_transaction", {
    text: "R95 breakfast at Wimpy",
    today: "2026-10-02",
    threadId: "t-breakfast-2",
  });
  const chatFuel = await mod.executeCaptureTool(root, mod.COMPANION_ACTOR, "capture_transaction", {
    text: "R150 petrol at Shell",
    today: "2026-10-05",
    threadId: "t-fuel",
  });
  const chatGroceries = await mod.executeCaptureTool(root, mod.COMPANION_ACTOR, "capture_transaction", {
    text: "R420 groceries at Woolworths",
    today: "2026-10-10",
    threadId: "t-groceries",
  });
  const chatBreakfastRow = await must(
    "getRow chat breakfast",
    mod.getRow(root, mod.FINANCE_DOMAIN_SLUG, mod.FINANCE_DB_IDS.manualCaptures, chatBreakfast.rowId),
  );
  const txnsAfterChat = await must(
    "listRows txns after chat",
    mod.listRows(root, mod.FINANCE_DOMAIN_SLUG, mod.FINANCE_DB_IDS.transactions),
  );
  const decisionsAfterChat = await must("listDecisions after chat", mod.listDecisions(root));
  check(
    "capture_transaction writes Manual captures with source chat and nothing in ledger or Decisions",
    chatBreakfast.posted === true &&
      chatFuel.posted === true &&
      chatGroceries.posted === true &&
      chatBreakfastRow.cells.source === "chat" &&
      chatBreakfastRow.cells.recon_status === "unreconciled" &&
      chatBreakfastRow.cells.date === "2026-10-02" &&
      chatBreakfastRow.cells.amount === -95 &&
      chatBreakfastRow.cells.logged_on === "2026-10-02" &&
      txnsAfterChat.length === 0 &&
      decisionsAfterChat.length === 0,
    `row=${JSON.stringify(chatBreakfastRow.cells)} txns=${txnsAfterChat.length} decisions=${decisionsAfterChat.length}`,
  );

  // Snapshot before reconciliation for the UI leg
  const rowsBeforeUi = await must(
    "listRows captures before ui",
    mod.listRows(root, mod.FINANCE_DOMAIN_SLUG, mod.FINANCE_DB_IDS.manualCaptures),
  );

  // 5 — Statement import #1: only ONE Rs95 breakfast on 2026-10-01.
  // One-to-one invariant: the 2026-10-01 breakfast matches; the 2026-10-02 Rs95
  // breakfast MUST NOT collapse onto the same statement row!
  const csv1 = [
    "date,amount,account,payee,external_id",
    "2026-10-01,-95,acct-cheque,WIMPY SANDTON,stmt-001",
  ].join("\n");
  await importCsvStatement(mod, root, "statement-oct-1.csv", csv1);
  const txns1 = await must(
    "listRows txns after batch 1",
    mod.listRows(root, mod.FINANCE_DOMAIN_SLUG, mod.FINANCE_DB_IDS.transactions),
  );
  const cap1After1 = await must(
    "getRow phone breakfast after batch 1",
    mod.getRow(root, mod.FINANCE_DOMAIN_SLUG, mod.FINANCE_DB_IDS.manualCaptures, phonePosted.rowId),
  );
  const cap2After1 = await must(
    "getRow chat breakfast after batch 1",
    mod.getRow(root, mod.FINANCE_DOMAIN_SLUG, mod.FINANCE_DB_IDS.manualCaptures, chatBreakfast.rowId),
  );
  check(
    "one-to-one: two Rs95 breakfasts do not collapse onto one statement row",
    txns1.length === 1 &&
      cap1After1.cells.recon_status === "matched" &&
      cap1After1.cells.matched_transaction === txns1[0].id &&
      cap1After1.cells.matched_amount === -95 &&
      cap1After1.cells.amount === -95 &&
      typeof cap1After1.cells.reconciled_on === "string" &&
      cap2After1.cells.recon_status === "unreconciled" &&
      cap2After1.cells.matched_transaction === null &&
      cap2After1.cells.matched_amount === null,
    `cap1=${JSON.stringify(cap1After1.cells)} / cap2=${JSON.stringify(cap2After1.cells)}`,
  );

  // 6 — Statement import #2: tolerance (-95.50 vs -95), ±1d settlement (2026-10-06 vs 2026-10-05),
  // plus two non-matching rows (+3d and out-of-tolerance -460 vs -420).
  const csv2 = [
    "date,amount,account,payee,external_id",
    "2026-10-02,-95.5,acct-cheque,WIMPY SANDTON,stmt-002",
    "2026-10-06,-150,acct-cheque,SHELL GARAGE,stmt-003",
    "2026-10-13,-420,acct-cheque,WOOLWORTHS,stmt-004",
    "2026-10-10,-460,acct-cheque,WOOLWORTHS,stmt-005",
  ].join("\n");
  await importCsvStatement(mod, root, "statement-oct-2.csv", csv2);

  const txns2 = await must(
    "listRows txns after batch 2",
    mod.listRows(root, mod.FINANCE_DOMAIN_SLUG, mod.FINANCE_DB_IDS.transactions),
  );
  const byExt = new Map(txns2.map((r) => [r.cells.external_id, r]));
  const cap2After2 = await must(
    "getRow chat breakfast after batch 2",
    mod.getRow(root, mod.FINANCE_DOMAIN_SLUG, mod.FINANCE_DB_IDS.manualCaptures, chatBreakfast.rowId),
  );
  const cap3After2 = await must(
    "getRow fuel after batch 2",
    mod.getRow(root, mod.FINANCE_DOMAIN_SLUG, mod.FINANCE_DB_IDS.manualCaptures, chatFuel.rowId),
  );
  const cap4After2 = await must(
    "getRow groceries after batch 2",
    mod.getRow(root, mod.FINANCE_DOMAIN_SLUG, mod.FINANCE_DB_IDS.manualCaptures, chatGroceries.rowId),
  );

  check(
    "tolerance match keeps original amount untouched and writes matched_amount as truth",
    cap2After2.cells.recon_status === "matched" &&
      cap2After2.cells.matched_transaction === byExt.get("stmt-002")?.id &&
      cap2After2.cells.amount === -95 &&
      cap2After2.cells.matched_amount === -95.5 &&
      typeof cap2After2.cells.reconciled_on === "string" &&
      typeof cap2After2.cells.recon_note === "string" &&
      cap2After2.cells.recon_note.includes("0.5"),
    `cap2=${JSON.stringify(cap2After2.cells)}`,
  );

  check(
    "date window matches ±1 day settlement and rejects +3d or out-of-tolerance rows",
    cap3After2.cells.recon_status === "matched" &&
      cap3After2.cells.matched_transaction === byExt.get("stmt-003")?.id &&
      cap3After2.cells.amount === -150 &&
      cap3After2.cells.matched_amount === -150 &&
      cap4After2.cells.recon_status === "unreconciled" &&
      cap4After2.cells.matched_transaction === null,
    `cap3=${JSON.stringify(cap3After2.cells)} / cap4=${JSON.stringify(cap4After2.cells)}`,
  );

  // Snapshot after batch 2 for UI leg
  const rowsAfterUi = await must(
    "listRows captures after batch 2",
    mod.listRows(root, mod.FINANCE_DOMAIN_SLUG, mod.FINANCE_DB_IDS.manualCaptures),
  );

  // 7 — Re-running reconcile_captures is idempotent and reverse-order capture insertion
  // still gives exact-day capture priority over ±1 day capture.
  const idempotent = await mod.executeCaptureTool(root, mod.COMPANION_ACTOR, "reconcile_captures", {
    reconciledOn: "2026-10-15",
  });
  check(
    "reconcile_captures is idempotent and never double-matches",
    idempotent.matched === 0 && idempotent.alreadyReconciled === 3 && idempotent.unmatched === 1,
    JSON.stringify(idempotent),
  );

  // Reverse-order insertion: log 2026-10-21 BEFORE 2026-10-20, import only 2026-10-20
  const capLate = await mod.executeCaptureTool(root, mod.COMPANION_ACTOR, "capture_transaction", {
    text: "R95 breakfast",
    today: "2026-10-21",
    threadId: "t-rev-late",
  });
  const capExact = await mod.executeCaptureTool(root, mod.COMPANION_ACTOR, "capture_transaction", {
    text: "R95 breakfast",
    today: "2026-10-20",
    threadId: "t-rev-exact",
  });
  const csv3 = [
    "date,amount,account,payee,external_id",
    "2026-10-20,-95,acct-cheque,CAFE,stmt-006",
  ].join("\n");
  await importCsvStatement(mod, root, "statement-oct-3.csv", csv3);
  const lateAfter = await must(
    "getRow late",
    mod.getRow(root, mod.FINANCE_DOMAIN_SLUG, mod.FINANCE_DB_IDS.manualCaptures, capLate.rowId),
  );
  const exactAfter = await must(
    "getRow exact",
    mod.getRow(root, mod.FINANCE_DOMAIN_SLUG, mod.FINANCE_DB_IDS.manualCaptures, capExact.rowId),
  );
  const allCaptures = await must(
    "listRows all captures",
    mod.listRows(root, mod.FINANCE_DOMAIN_SLUG, mod.FINANCE_DB_IDS.manualCaptures),
  );
  const matchedTxnIds = allCaptures
    .filter((r) => r.cells.recon_status === "matched")
    .map((r) => r.cells.matched_transaction);
  check(
    "exact date beats ±1 day regardless of capture order and all matches remain 1-to-1",
    exactAfter.cells.recon_status === "matched" &&
      lateAfter.cells.recon_status === "unreconciled" &&
      matchedTxnIds.length === new Set(matchedTxnIds).size,
    `exact=${exactAfter.cells.recon_status} late=${lateAfter.cells.recon_status} matchedTxnIds=${JSON.stringify(matchedTxnIds)}`,
  );

  // 8 — Dashboards read ONLY finance:transactions, never both!
  const txnSumView = await must(
    "runView finance:transactions sum",
    mod.runView(root, mod.FINANCE_DOMAIN_SLUG, {
      databaseId: mod.FINANCE_DB_IDS.transactions,
      title: "Total spend",
      presentation: "metric",
      groupBy: null,
      timeBucket: null,
      timeColumnId: "date",
      timeWindow: "all",
      filters: [],
      measure: "sum",
      measureColumnId: "amount",
      per: null,
      sort: { by: "value", dir: "desc" },
      limit: 12,
      columns: [],
    }),
  );
  const expectedLedgerSum = -95 + -95.5 + -150 + -420 + -460 + -95; // -1315.5
  const viewValue = txnSumView.summary?.value ?? txnSumView.rows[0]?.[1];

  const phoneSpend = await must(
    "phoneMetric month_spend",
    mod.phoneMetric(root, "month_spend", new Date("2026-10-25T12:00:00Z")),
  );

  const mixedSpecCheck = await mod.saveView(root, mod.FINANCE_DOMAIN_SLUG, {
    databaseId: mod.FINANCE_DB_IDS.transactions,
    title: "Mixed ledger and captures",
    presentation: "metric",
    measure: "sum",
    measureColumnId: "amount",
    blocks: [
      {
        id: "ledger",
        title: "Ledger",
        databaseId: mod.FINANCE_DB_IDS.transactions,
        presentation: "metric",
        measure: "sum",
        measureColumnId: "amount",
      },
      {
        id: "captures",
        title: "Captures",
        databaseId: mod.FINANCE_DB_IDS.manualCaptures,
        presentation: "metric",
        measure: "sum",
        measureColumnId: "amount",
      },
    ],
  });

  check(
    "dashboards read only finance:transactions and refuse mixing both databases",
    viewValue === expectedLedgerSum &&
      phoneSpend?.value === Math.abs(expectedLedgerSum) &&
      mixedSpecCheck.ok === false &&
      /both finance:transactions and finance:manual-captures/.test(mixedSpecCheck.error),
    `viewValue=${viewValue} expected=${expectedLedgerSum} phoneSpend=${phoneSpend?.value} mixedCheck=${JSON.stringify(mixedSpecCheck)}`,
  );

  // 9 — Confirm NO Decisions were ever created by captures or reconciliation
  // (the only Decision in the vault is the 1 CSV mapping approval from statement import).
  const allDecisions = await must("listDecisions final", mod.listDecisions(root));
  const nonMappingDecisions = allDecisions.filter((d) => d.target?.type !== "mapping");
  check(
    "captures and reconciliation file zero Decisions",
    nonMappingDecisions.length === 0,
    `total=${allDecisions.length} nonMapping=${nonMappingDecisions.length}`,
  );

  // 10 — Render shipped DatabasePage in Electron and capture screenshot proof
  const databases = await must("listDatabases financial", mod.listDatabases(root, mod.FINANCE_DOMAIN_SLUG));
  const ui = await uiLeg({
    meta: manualDb,
    rowsBefore: rowsBeforeUi,
    rowsAfter: rowsAfterUi,
    databases,
    reconcileResult: {
      scanned: 4,
      matched: 3,
      unmatched: 1,
      alreadyReconciled: 0,
      matches: [],
    },
  });

  const report = {
    pass: failures.length === 0,
    failures,
    scenarios,
    ui,
  };
  fs.writeFileSync(
    path.join(artifactsDir, "capture-reconcile.json"),
    `${JSON.stringify(report, null, 2)}\n`,
  );
  fs.writeFileSync(
    path.join(scratchDir, "capture-reconcile.json"),
    `${JSON.stringify(report, null, 2)}\n`,
  );
  process.exitCode = failures.length === 0 ? 0 : 1;
}

app.whenReady().then(async () => {
  try {
    await run();
  } catch (err) {
    console.error(err);
    failures.push(err instanceof Error ? err.message : String(err));
    const report = { pass: false, failures, scenarios };
    fs.writeFileSync(
      path.join(artifactsDir, "capture-reconcile.json"),
      `${JSON.stringify(report, null, 2)}\n`,
    );
    fs.writeFileSync(
      path.join(scratchDir, "capture-reconcile.json"),
      `${JSON.stringify(report, null, 2)}\n`,
    );
    process.exitCode = 1;
  } finally {
    app.quit();
  }
});
