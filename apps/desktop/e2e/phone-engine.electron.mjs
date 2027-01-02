/**
 * Drives the phone client's vault engine and turns its checks into
 * `e2e/artifacts/phone-engine.json`.
 *
 *   node_modules/.bin/electron e2e/phone-engine.electron.mjs
 *
 * Exit code 0 = every scenario held. The report is the repeatable artifact:
 * same command, same scenarios, no eyeballing a vault by hand.
 *
 * WHAT THIS COVERS
 *
 * The real `packages/vault-core` modules, bundled with the same esbuild call
 * `scripts/dev.mjs` uses for main, against a real vault on disk with the Finance
 * kit installed:
 *
 *   - the draft queue: one file per draft, idempotency by clientId, the caps,
 *     the capture-date clamp, corrupt-file recovery, withdrawal;
 *   - the device roster: the four-device cap, hashes only, removal;
 *   - the pinned metric: spend, income, transfers, both currencies, a missing
 *     FX rate, net worth, and a vault without the kit;
 *   - the vault-level settings the metric pin lives in.
 *
 * WHAT IT DOES NOT COVER
 *
 * The door, the HTTP surface, and the pairing cookie land in the next task; this
 * rig never binds a port. The chat strip and the phone app are the UI rig's
 * territory. It uses the queue's own functions rather than a page because the
 * engine is the thing under test.
 */
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import { app, nativeTheme } from "electron";
import { build } from "esbuild";

// A rig runs hidden beside every other rig in the suite; a window that is
// occluded stops painting, so keep it painting even though this rig opens none.
app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..", "..", "..");
const artifactsDir = path.join(here, "artifacts");
const userDataDir = path.join(artifactsDir, "userdata", "phone-engine");
fs.mkdirSync(userDataDir, { recursive: true });
app.setPath("userData", userDataDir);

const BUNDLE = path.join(artifactsDir, ".phone-engine.bundle.mjs");

/** A vault of this run's own; a fixed path would let one interrupted run poison
 *  every later one on Windows, where a closing handle refuses the next remove. */
const stamp = `${process.pid}-${Date.now().toString(36)}`;
const VAULT = path.join(userDataDir, `vault-${stamp}`);
const CAP_VAULT = path.join(userDataDir, `vault-cap-${stamp}`);
const CORRUPT_VAULT = path.join(userDataDir, `vault-corrupt-${stamp}`);
const NO_KIT_VAULT = path.join(userDataDir, `vault-nokit-${stamp}`);
const DOOR_VAULT = path.join(userDataDir, `vault-door-${stamp}`);
const DOOR_V2_VAULT = path.join(userDataDir, `vault-door-v2-${stamp}`);
const SERVICE_VAULT = path.join(userDataDir, `vault-service-${stamp}`);
const STATIC_DIR = path.join(artifactsDir, "phone-door-static");

function pruneOldVaults() {
  let entries = [];
  try {
    entries = fs.readdirSync(userDataDir);
  } catch {
    return;
  }
  for (const entry of entries) {
    if (!entry.startsWith("vault-")) continue;
    const full = path.join(userDataDir, entry);
    if ([VAULT, CAP_VAULT, CORRUPT_VAULT, NO_KIT_VAULT, DOOR_VAULT, DOOR_V2_VAULT, SERVICE_VAULT].includes(full)) continue;
    try {
      fs.rmSync(full, { recursive: true, force: true, maxRetries: 3 });
    } catch {
      // A leftover another process still holds is that process's problem.
    }
  }
}

async function loadModules() {
  await build({
    stdin: {
      contents: [
        `export * from ${JSON.stringify(path.join(repoRoot, "packages/vault-core/src/index.ts"))};`,
        `export * from ${JSON.stringify(path.join(repoRoot, "apps/desktop/electron/phone-door.ts"))};`,
        `export * from ${JSON.stringify(path.join(repoRoot, "apps/desktop/electron/phone-transcription.ts"))};`,
        `export * from ${JSON.stringify(path.join(repoRoot, "apps/desktop/electron/e2e-overrides.ts"))};`,
        `export * from ${JSON.stringify(path.join(repoRoot, "apps/desktop/electron/phone-service.ts"))};`,
        `export * from ${JSON.stringify(path.join(repoRoot, "apps/desktop/electron/phone-machine.ts"))};`,
        `export * from ${JSON.stringify(path.join(repoRoot, "apps/desktop/electron/companion-client.ts"))};`,
      ].join("\n"),
      resolveDir: repoRoot,
      sourcefile: "phone-engine.entry.ts",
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

const failures = [];
const scenarios = [];
const check = (name, condition, detail) => {
  scenarios.push({ name, pass: Boolean(condition), detail: detail ?? null });
  if (!condition) failures.push(`${name}: ${detail}`);
  return Boolean(condition);
};

function todayIso(now = new Date()) {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

function daysAgoIso(days, now = new Date()) {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - days);
  return todayIso(d);
}

function previousMonthIso(now = new Date()) {
  const d = new Date(now.getFullYear(), now.getMonth() - 1, 15);
  return todayIso(d);
}

async function must(label, promise) {
  const res = await promise;
  if (!res || res.ok !== true) {
    throw new Error(`${label}: ${res && res.error ? res.error : JSON.stringify(res)}`);
  }
  return res.value;
}

async function makeVault(mod, dir, { kit = true, name = "Phone rig" } = {}) {
  fs.mkdirSync(dir, { recursive: true });
  await must("createVault", mod.createVault(dir, name));
  if (kit) {
    // Areas seed locked; the kit lives in the Finance area, so open it first.
    await must("unlockDomain", mod.unlockDomain(dir, mod.FINANCE_DOMAIN_SLUG));
    const installed = await must("installFinanceKit", mod.installFinanceKit(dir, mod.USER_ACTOR));
    if (installed.applied !== true) throw new Error("installFinanceKit filed a Decision instead of applying");
  }
  return dir;
}

function registryPath(root) {
  return path.join(root, "domains", "financial", "data", "registry.json");
}

/** Set the USD→ZAR rate the metric and net worth convert with. */
function setFxRate(root, rate) {
  const p = registryPath(root);
  const registry = JSON.parse(fs.readFileSync(p, "utf8"));
  registry.finance = {
    homeCurrency: "ZAR",
    usdZarRate: rate,
    usdZarAsOf: rate === null ? null : todayIso(),
    defaultCaptureAccountId: registry.finance?.defaultCaptureAccountId ?? null,
  };
  fs.writeFileSync(p, `${JSON.stringify(registry, null, 2)}\n`);
}

/** Two accounts and five transactions: two ZAR, one USD, one transfer, one
 *  last month. That covers every rule the metric has to keep. */
async function seedFinance(mod, root) {
  const accounts = [
    {
      id: "rig-acct-zar",
      cells: {
        name: "Cheque",
        type: "checking",
        currency: "ZAR",
        opening_balance: 1000,
        opening_as_of: "2000-01-01",
      },
    },
    {
      id: "rig-acct-usd",
      cells: {
        name: "USD card",
        type: "credit",
        currency: "USD",
        opening_balance: 100,
        opening_as_of: "2000-01-01",
      },
    },
  ];
  for (const account of accounts) {
    await must(`account ${account.id}`, mod.upsertRow(root, mod.FINANCE_DOMAIN_SLUG, mod.FINANCE_DB_IDS.accounts, account));
  }

  const today = todayIso();
  const txns = [
    { id: "rig-tx-spend-zar", date: today, amount: -100, account: "rig-acct-zar", transfer_id: null },
    { id: "rig-tx-income-zar", date: today, amount: 500, account: "rig-acct-zar", transfer_id: null },
    { id: "rig-tx-spend-usd", date: today, amount: -20, account: "rig-acct-usd", transfer_id: null },
    { id: "rig-tx-transfer", date: today, amount: -50, account: "rig-acct-zar", transfer_id: "rig-transfer-1" },
    { id: "rig-tx-prior-month", date: previousMonthIso(), amount: -999, account: "rig-acct-zar", transfer_id: null },
  ];
  for (const txn of txns) {
    await must(`txn ${txn.id}`, mod.upsertRow(root, mod.FINANCE_DOMAIN_SLUG, mod.FINANCE_DB_IDS.transactions, {
      id: txn.id,
      cells: {
        date: txn.date,
        amount: txn.amount,
        account: txn.account,
        category: null,
        payee: "Rig",
        notes: null,
        source_file: null,
        provenance: "rig",
        external_id: null,
        transfer_id: txn.transfer_id,
      },
    }));
  }
}

function draftInput(overrides = {}) {
  return {
    clientId: randomUUID(),
    deviceId: "rig-device-1",
    deviceName: "iPhone",
    text: "R85 Pick n Pay food",
    captureDate: todayIso(),
    capturedAt: new Date().toISOString(),
    ...overrides,
  };
}

async function queueLeg(mod) {
  const root = await makeVault(mod, VAULT);
  await seedFinance(mod, root);
  setFxRate(root, 18.5);

  // 1 — a queued draft is a file, not a transaction.
  const input = draftInput();
  const queued = await must("queuePhoneDraft", mod.queuePhoneDraft(root, input, new Date().toISOString()));
  const draftFile = mod.phonePaths(root).draftJson(input.clientId);
  const onDisk = JSON.parse(fs.readFileSync(draftFile, "utf8"));
  const txns = await must("listRows txns", mod.listRows(root, mod.FINANCE_DOMAIN_SLUG, mod.FINANCE_DB_IDS.transactions));
  check(
    "queue writes one pending file and no transaction",
    queued.created === true && onDisk.status === "pending" && queued.draft.text === input.text && txns.length === 5,
    `created ${queued.created} / status ${onDisk.status} / rows ${txns.length}`,
  );

  // 2 — the client's retry is the same draft.
  const retried = await must("queuePhoneDraft retry", mod.queuePhoneDraft(root, input, new Date().toISOString()));
  check(
    "queue is idempotent by clientId",
    retried.created === false && retried.draft.clientId === input.clientId,
    `created ${retried.created} / id ${retried.draft?.clientId}`,
  );

  // 3 — bad input writes nothing.
  const before = fs.readdirSync(mod.phonePaths(root).draftsDir).length;
  const empty = await mod.queuePhoneDraft(root, draftInput({ text: "   " }), new Date().toISOString());
  const long = await mod.queuePhoneDraft(root, draftInput({ text: "x".repeat(501) }), new Date().toISOString());
  const badId = await mod.queuePhoneDraft(root, draftInput({ clientId: "not-a-uuid" }), new Date().toISOString());
  const after = fs.readdirSync(mod.phonePaths(root).draftsDir).length;
  check(
    "queue refuses bad input",
    !empty.ok && !long.ok && !badId.ok && before === after,
    `empty ${empty.ok} / long ${long.ok} / badId ${badId.ok} / files ${before}→${after}`,
  );

  // 4 — the date is clamped to the week before today.
  const old = draftInput({ captureDate: daysAgoIso(30) });
  const clamped = await must("clamp", mod.queuePhoneDraft(root, old, new Date().toISOString()));
  check(
    "captureDate clamps to a week",
    clamped.draft.captureDate === todayIso() && clamped.draft.captureDateClamped === true,
    `date ${clamped.draft.captureDate} / clamped ${clamped.draft.captureDateClamped}`,
  );

  // 5 — withdrawal is a pending draft's move, once.
  const withdrawId = randomUUID();
  await must("queue for withdraw", mod.queuePhoneDraft(root, draftInput({ clientId: withdrawId }), new Date().toISOString()));
  const withdrawn = await must("withdraw", mod.withdrawPhoneDraft(root, withdrawId, "rig-device-1"));
  const again = await mod.withdrawPhoneDraft(root, withdrawId, "rig-device-1");
  const postedId = randomUUID();
  await must("queue for posted", mod.queuePhoneDraft(root, draftInput({ clientId: postedId }), new Date().toISOString()));
  await must("resolve posted", mod.resolvePhoneDraft(root, postedId, { status: "posted", rowId: "row-1", receipt: "receipt" }));
  const postedWithdraw = await mod.withdrawPhoneDraft(root, postedId, "rig-device-1");
  check(
    "withdraw is pending-only",
    withdrawn.draft.status === "dismissed" && again.ok === true && postedWithdraw.ok === false,
    `status ${withdrawn.draft.status} / again ${again.ok} / posted ${postedWithdraw.ok}`,
  );

  // 6 — the metric: spend and income, in the home currency, transfers and last
  // month excluded.
  const spend = await must("month_spend", mod.phoneMetric(root, "month_spend", new Date()));
  const income = await must("month_income", mod.phoneMetric(root, "month_income", new Date()));
  check(
    "metric month_spend and month_income",
    spend.value === 470 && spend.currency === "ZAR" && income.value === 500 && income.currency === "ZAR",
    `spend ${JSON.stringify(spend.value)} / income ${JSON.stringify(income.value)}`,
  );

  // 7 — net worth is netWorth's own answer, not a second calculation.
  const netWorth = await must("netWorth", mod.netWorth(root, { asOf: todayIso() }));
  const netWorthMetric = await must("net_worth metric", mod.phoneMetric(root, "net_worth", new Date()));
  check(
    "metric net_worth",
    netWorthMetric.value === netWorth.zar && netWorthMetric.secondary === null,
    `metric ${JSON.stringify(netWorthMetric.value)} / netWorth ${JSON.stringify(netWorth.zar)}`,
  );

  // 8 — mixed currencies with no rate is a warning, not a wrong number.
  setFxRate(root, null);
  const noRateSpend = await must("month_spend no rate", mod.phoneMetric(root, "month_spend", new Date()));
  const noRateNetWorth = await must("net_worth no rate", mod.phoneMetric(root, "net_worth", new Date()));
  const noRateReport = await must("netWorth no rate", mod.netWorth(root, { asOf: todayIso() }));
  check(
    "metric refuses a mixed total without a rate",
    noRateSpend.value === null &&
      noRateSpend.warnings.length > 0 &&
      noRateNetWorth.value === noRateReport.byCurrency.ZAR &&
      noRateNetWorth.secondary?.currency === "USD" &&
      noRateNetWorth.secondary?.value === noRateReport.byCurrency.USD,
    `spend ${JSON.stringify(noRateSpend.value)} / warnings ${noRateSpend.warnings.length} / net worth ${JSON.stringify(noRateNetWorth.value)} + ${JSON.stringify(noRateNetWorth.secondary)}`,
  );

  // 9 — the vault's settings carry the pin.
  const fresh = await must("settings", mod.readPhoneSettings(root));
  const wrote = await must("writePhoneMetric", mod.writePhoneMetric(root, "month_spend"));
  const reread = await must("reread settings", mod.readPhoneSettings(root));
  const unknown = await mod.writePhoneMetric(root, "not_a_metric");
  check(
    "settings default and write",
    fresh.metric === null && wrote.metric === "month_spend" && reread.metric === "month_spend" && unknown.ok === false,
    `fresh ${fresh.metric} / wrote ${wrote.metric} / reread ${reread.metric} / unknown ${unknown.ok}`,
  );

  // 10 — the devices: four, hashed, removable.
  const devicesPath = mod.phonePaths(root).devicesJson;
  const deviceIds = [];
  for (let i = 1; i <= 4; i += 1) {
    const device = await must(`device ${i}`, mod.addPhoneDevice(root, { name: `Phone ${i}`, tokenHash: `hash-${i}` }));
    deviceIds.push(device.id);
  }
  const fifth = await mod.addPhoneDevice(root, { name: "Phone 5", tokenHash: "hash-5" });
  const devicesFile = JSON.parse(fs.readFileSync(devicesPath, "utf8"));
  const hashesOnly = devicesFile.devices.every(
    (device) =>
      typeof device.tokenHash === "string" &&
      !("token" in device) &&
      !("secret" in device),
  );
  const removed = await must("remove device", mod.removePhoneDevice(root, deviceIds[0]));
  const devicesAfter = await must("read devices", mod.readPhoneDevices(root));
  check(
    "devices cap and hashes",
    fifth.ok === false &&
      hashesOnly &&
      devicesAfter.length === 3 &&
      removed.removed === true,
    `fifth ${fifth.ok} / hashes ${hashesOnly} / after ${devicesAfter.length} / removed ${removed.removed}`,
  );

  return { root };
}

async function rowCount(mod, root) {
  const rows = await must(
    "listRows manualCaptures",
    mod.listRows(root, mod.FINANCE_DOMAIN_SLUG, mod.FINANCE_DB_IDS.manualCaptures),
  );
  return rows.length;
}

async function txnCount(mod, root) {
  const rows = await must(
    "listRows txns",
    mod.listRows(root, mod.FINANCE_DOMAIN_SLUG, mod.FINANCE_DB_IDS.transactions),
  );
  return rows.length;
}

async function toolsLeg(mod, root) {
  const agent = mod.COMPANION_ACTOR;
  const post = (args) => mod.executePhoneTool(root, agent, "post_phone_draft", args);
  const dismiss = (args) => mod.executePhoneTool(root, agent, "dismiss_phone_draft", args);

  // 1 — one confirmed draft, one row in Manual captures (source: phone,
  // recon_status: unreconciled), nothing in finance:transactions, no Decision.
  const before = await rowCount(mod, root);
  const txnsBefore = await txnCount(mod, root);
  const decisionsBefore = (await must("listDecisions before", mod.listDecisions(root))).length;
  const postedId = randomUUID();
  await must(
    "queue for post",
    mod.queuePhoneDraft(root, draftInput({ clientId: postedId, text: "R85 Pick n Pay food" }), new Date().toISOString()),
  );
  const posted = await post({ clientId: postedId });
  const after = await rowCount(mod, root);
  const txnsAfter = await txnCount(mod, root);
  const decisionsAfter = (await must("listDecisions after", mod.listDecisions(root))).length;
  const postedDraft = await must("read posted draft", mod.readPhoneDraft(root, postedId));
  const postedRow = await must(
    "get posted row",
    mod.getRow(root, mod.FINANCE_DOMAIN_SLUG, mod.FINANCE_DB_IDS.manualCaptures, posted.rowId),
  );
  const log = await must("read log", mod.readLog(root));
  const logged = [...log].reverse().find((event) => event.payload?.phoneDraftId === postedId);
  check(
    "post posts one row and resolves the draft",
    posted.posted === true &&
      posted.resolved === true &&
      after === before + 1 &&
      txnsAfter === txnsBefore &&
      decisionsAfter === decisionsBefore &&
      postedDraft.status === "posted" &&
      postedDraft.rowId === posted.rowId &&
      postedRow.cells.amount === -85 &&
      postedRow.cells.source === "phone" &&
      postedRow.cells.recon_status === "unreconciled" &&
      logged?.type === "capture.posted" &&
      logged?.actor?.name === "Hermes",
    `posted ${posted.posted} / captures ${before}→${after} / txns ${txnsBefore}→${txnsAfter} / decisions ${decisionsBefore}→${decisionsAfter} / status ${postedDraft.status} / amount ${postedRow?.cells?.amount} / source ${postedRow?.cells?.source} / recon ${postedRow?.cells?.recon_status} / log ${logged?.type} by ${logged?.actor?.name}`,
  );

  // 2 — an ambiguous draft asks, stays pending, and posts once corrected.
  const ambiguousId = randomUUID();
  await must(
    "queue for ambiguous",
    mod.queuePhoneDraft(root, draftInput({ clientId: ambiguousId, text: "food" }), new Date().toISOString()),
  );
  const asked = await post({ clientId: ambiguousId });
  const askedDraft = await must("read asked draft", mod.readPhoneDraft(root, ambiguousId));
  const rowsAfterAsk = await rowCount(mod, root);
  check(
    "ambiguous draft stays pending",
    asked.posted === false &&
      asked.ask === "What amount?" &&
      asked.draftStillPending === true &&
      askedDraft.status === "pending" &&
      rowsAfterAsk === after,
    `posted ${asked.posted} / ask ${JSON.stringify(asked.ask)} / status ${askedDraft.status} / rows ${rowsAfterAsk}`,
  );
  const corrected = await post({ clientId: ambiguousId, text: "R85 Pick n Pay food" });
  const correctedDraft = await must("read corrected draft", mod.readPhoneDraft(root, ambiguousId));
  const rowsAfterCorrect = await rowCount(mod, root);
  check(
    "the correction posts once",
    corrected.posted === true &&
      correctedDraft.status === "posted" &&
      correctedDraft.text === "R85 Pick n Pay food" &&
      rowsAfterCorrect === rowsAfterAsk + 1,
    `posted ${corrected.posted} / status ${correctedDraft.status} / text ${correctedDraft.text} / rows ${rowsAfterCorrect}`,
  );

  // 3 — a handled draft is not posted twice.
  const rowsBeforeAgain = await rowCount(mod, root);
  const again = await post({ clientId: postedId });
  const rowsAfterAgain = await rowCount(mod, root);
  check(
    "posting a resolved draft posts nothing",
    again.alreadyResolved === "posted" && rowsAfterAgain === rowsBeforeAgain,
    `alreadyResolved ${again.alreadyResolved} / rows ${rowsBeforeAgain}→${rowsAfterAgain}`,
  );

  // 4 — dismissing is not posting.
  const dismissedId = randomUUID();
  await must(
    "queue for dismiss",
    mod.queuePhoneDraft(root, draftInput({ clientId: dismissedId, text: "coffee" }), new Date().toISOString()),
  );
  const rowsBeforeDismiss = await rowCount(mod, root);
  const dismissed = await dismiss({ clientId: dismissedId });
  const dismissedDraft = await must("read dismissed draft", mod.readPhoneDraft(root, dismissedId));
  const rowsAfterDismiss = await rowCount(mod, root);
  check(
    "dismiss writes no row",
    dismissed.status === "dismissed" &&
      dismissedDraft.status === "dismissed" &&
      rowsAfterDismiss === rowsBeforeDismiss,
    `status ${dismissed.status} / draft ${dismissedDraft.status} / rows ${rowsBeforeDismiss}→${rowsAfterDismiss}`,
  );

  // 5 — an id that is not a draft posts nothing.
  const unknown = await post({ clientId: randomUUID() });
  check(
    "unknown clientId is NOT_FOUND",
    unknown?.error?.code === "NOT_FOUND",
    `error ${JSON.stringify(unknown)}`,
  );

  // 6 — a connected agent never gets the phone's tools.
  const grant = {
    agentId: "rig-agent",
    name: "Rig agent",
    access: "write",
    domainSlugs: ["financial"],
    schedule: false,
  };
  const verdicts = ["list_phone_drafts", "post_phone_draft", "dismiss_phone_draft"].map(
    (name) => mod.toolAllowed(name, grant),
  );
  check(
    "connected agents are refused",
    verdicts.every((verdict) => verdict === "FORBIDDEN"),
    `verdicts ${verdicts.join(", ")}`,
  );

  // 7 — two confirmations in flight are one row.
  const doubleId = randomUUID();
  await must(
    "queue for double",
    mod.queuePhoneDraft(root, draftInput({ clientId: doubleId, text: "R12 bus" }), new Date().toISOString()),
  );
  const rowsBeforeDouble = await rowCount(mod, root);
  const [first, second] = await Promise.all([
    post({ clientId: doubleId }),
    post({ clientId: doubleId }),
  ]);
  const rowsAfterDouble = await rowCount(mod, root);
  const doubleDraft = await must("read double draft", mod.readPhoneDraft(root, doubleId));
  check(
    "double post is one row",
    rowsAfterDouble === rowsBeforeDouble + 1 &&
      doubleDraft.status === "posted" &&
      [first, second].filter((outcome) => outcome.posted === true || outcome.alreadyResolved).length === 2,
    `rows ${rowsBeforeDouble}→${rowsAfterDouble} / first ${JSON.stringify(first)} / second ${JSON.stringify(second)}`,
  );
}

async function capLeg(mod) {
  const root = await makeVault(mod, CAP_VAULT);
  for (let i = 0; i < 100; i += 1) {
    const queued = await mod.queuePhoneDraft(root, draftInput(), new Date().toISOString());
    if (!queued.ok) {
      check("queue cap is 100", false, `draft ${i + 1} failed early: ${queued.error}`);
      return;
    }
  }
  const over = await mod.queuePhoneDraft(root, draftInput(), new Date().toISOString());
  const files = fs.readdirSync(mod.phonePaths(root).draftsDir).length;
  check(
    "queue cap is 100",
    over.ok === false && /full/i.test(over.error) && files === 100,
    `over ${over.ok} / error ${over.error} / files ${files}`,
  );
}

async function corruptLeg(mod) {
  const root = await makeVault(mod, CORRUPT_VAULT);
  const paths = mod.phonePaths(root);
  fs.mkdirSync(paths.draftsDir, { recursive: true });
  const badFile = path.join(paths.draftsDir, "00000000-0000-4000-8000-000000000000.json");
  fs.writeFileSync(badFile, "{not json\n");
  const listed = await must("list corrupt", mod.listPhoneDrafts(root));
  check(
    "corrupt draft is skipped, not deleted",
    listed.drafts.length === 0 && listed.skipped === 1 && fs.existsSync(badFile),
    `drafts ${listed.drafts.length} / skipped ${listed.skipped} / exists ${fs.existsSync(badFile)}`,
  );
}

async function noKitLeg(mod) {
  const root = await makeVault(mod, NO_KIT_VAULT, { kit: false });
  const metric = await mod.phoneMetric(root, "month_spend", new Date());
  check(
    "metric with no kit",
    metric.ok === false && /Finance kit/.test(metric.error),
    `ok ${metric.ok} / error ${metric.error}`,
  );
}

function rawRequest({ port, method = "GET", path: requestPath, headers = {}, body = null }) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: "127.0.0.1", port, method, path: requestPath, headers },
      (res) => {
        let text = "";
        res.on("data", (chunk) => {
          text += chunk;
        });
        res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, text }));
      },
    );
    req.on("error", reject);
    if (body !== null) req.write(body);
    req.end();
  });
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

function makeStaticDir() {
  fs.rmSync(STATIC_DIR, { recursive: true, force: true });
  fs.mkdirSync(path.join(STATIC_DIR, "assets"), { recursive: true });
  fs.writeFileSync(
    path.join(STATIC_DIR, "index.html"),
    "<!doctype html><html><head><title>LifeQuest phone</title></head><body><div id=root></div></body></html>\n",
  );
  fs.writeFileSync(path.join(STATIC_DIR, "sw.js"), "self.addEventListener('fetch', () => {});\n");
  fs.writeFileSync(path.join(STATIC_DIR, "manifest.webmanifest"), "{}\n");
  fs.writeFileSync(path.join(STATIC_DIR, "assets", "app.js"), "console.log('phone');\n");
  return STATIC_DIR;
}

function api(door, origin, route, opts = {}) {
  const headers = { Origin: origin, ...(opts.body ? { "Content-Type": "application/json" } : {}), ...(opts.headers ?? {}) };
  return fetch(`${door.url}/api/phone${route}`, { ...opts, headers });
}

async function doorLeg(mod) {
  const root = await makeVault(mod, DOOR_VAULT, { kit: false, name: "Phone door" });
  const staticDir = makeStaticDir();
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const machine = mod.createPhoneMachineDevices(
    path.join(userDataDir, `phone-machine-${stamp}.json`),
  );
  const created = await mod.createPhoneDoor({
    root,
    vaultName: "Phone door",
    staticDir,
    port,
    publicOrigin: origin,
    pairingTtlMs: 60_000,
    machine,
  });
  if (!created.ok) throw new Error(`createPhoneDoor: ${created.error}`);
  const door = created.value;

  try {
    // 1 — the shell is served, the root redirects, and a climb out of the
    // static directory finds nothing.
    const shell = await fetch(`${door.url}/phone/`);
    const shellBody = await shell.text();
    const rootRedirect = await fetch(`${door.url}/`, { redirect: "manual" });
    const traversal = await rawRequest({ port: door.port, path: "/phone/%2e%2e/secret" });
    check(
      "static shell is served",
      shell.status === 200 &&
        /text\/html/.test(shell.headers.get("content-type") ?? "") &&
        shellBody.includes("LifeQuest phone") &&
        (shell.headers.get("content-security-policy") ?? "").includes("default-src 'self'") &&
        shell.headers.get("cache-control") === "no-store" &&
        rootRedirect.status === 302 &&
        rootRedirect.headers.get("location") === "/phone/" &&
        traversal.status === 404,
      `shell ${shell.status} / csp ${shell.headers.get("content-security-policy")} / root ${rootRedirect.status} / traversal ${traversal.status}`,
    );

    // 2 — one code, one device, one cookie.
    const minted = door.mintPairingCode();
    if (!minted.ok) throw new Error(`mint: ${minted.error}`);
    const pair = await api(door, origin, "/pair", {
      method: "POST",
      body: JSON.stringify({ code: minted.value.code, deviceName: "iPhone" }),
    });
    const pairBody = await pair.json();
    const setCookie = pair.headers.get("set-cookie") ?? "";
    const cookie = setCookie.split(";")[0] ?? "";
    const secret = cookie.includes(".") ? cookie.slice(cookie.indexOf(".") + 1) : "";
    const devices = await must("read devices", mod.readPhoneDevices(root));
    const devicesRaw = fs.readFileSync(mod.phonePaths(root).devicesJson, "utf8");
    check(
      "pairing sets one device",
      pair.status === 200 &&
        pairBody.deviceId === devices[0]?.id &&
        /HttpOnly/.test(setCookie) &&
        /Secure/.test(setCookie) &&
        /SameSite=Strict/.test(setCookie) &&
        devices.length === 1 &&
        devices[0].tokenHash.length === 64 &&
        secret.length > 0 &&
        !devicesRaw.includes(secret),
      `status ${pair.status} / cookies ${setCookie} / devices ${devices.length} / hash ${devices[0]?.tokenHash?.length} / secretLeaked ${devicesRaw.includes(secret)}`,
    );

    // 3 — the code is single-use, and a wrong one is refused.
    const single = door.mintPairingCode();
    if (!single.ok) throw new Error(`mint: ${single.error}`);
    const wrong = await api(door, origin, "/pair", {
      method: "POST",
      body: JSON.stringify({ code: "AAAAAAAA", deviceName: "Wrong" }),
    });
    const used = await api(door, origin, "/pair", {
      method: "POST",
      body: JSON.stringify({ code: single.value.code, deviceName: "Second" }),
    });
    const reused = await api(door, origin, "/pair", {
      method: "POST",
      body: JSON.stringify({ code: single.value.code, deviceName: "Second" }),
    });

    // An expired code is refused too. A second door with a 10 ms window is the
    // only way to make a code old without waiting five minutes.
    const expiredPort = await freePort();
    const expiredOrigin = `http://127.0.0.1:${expiredPort}`;
    const expiredDoorRes = await mod.createPhoneDoor({
      root,
      vaultName: "Phone door",
      staticDir,
      port: expiredPort,
      publicOrigin: expiredOrigin,
      pairingTtlMs: 10,
      machine,
    });
    if (!expiredDoorRes.ok) throw new Error(`expired door: ${expiredDoorRes.error}`);
    const expiredDoor = expiredDoorRes.value;
    const expiredCode = expiredDoor.mintPairingCode();
    if (!expiredCode.ok) throw new Error(`mint expired: ${expiredCode.error}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
    const expired = await api(expiredDoor, expiredOrigin, "/pair", {
      method: "POST",
      body: JSON.stringify({ code: expiredCode.value.code, deviceName: "Late" }),
    });
    await expiredDoor.close();
    check(
      "pairing rejects bad codes",
      wrong.status === 401 &&
        used.status === 200 &&
        reused.status === 401 &&
        expired.status === 401,
      `wrong ${wrong.status} / used ${used.status} / reused ${reused.status} / expired ${expired.status}`,
    );

    // 4 — the lock is ten failures, and the eleventh attempt is throttled.
    const locked = door.mintPairingCode();
    if (!locked.ok) throw new Error(`mint: ${locked.error}`);
    const attempts = [];
    for (let i = 0; i < 11; i += 1) {
      attempts.push(
        (
          await api(door, origin, "/pair", {
            method: "POST",
            body: JSON.stringify({ code: "AAAAAAAA", deviceName: "Guess" }),
          })
        ).status,
      );
    }
    check(
      "pairing is rate-limited",
      attempts.slice(0, 9).every((status) => status === 401) &&
        attempts[9] === 429 &&
        attempts[10] === 429,
      `attempts ${attempts.join(",")}`,
    );

    // 5 — every call after this needs the cookie.
    const stateHeaders = { Cookie: cookie };
    const noCookie = await fetch(`${door.url}/api/phone/state`);
    const badCookie = await fetch(`${door.url}/api/phone/state`, {
      headers: { Cookie: `${cookie.slice(0, -1)}${cookie.endsWith("A") ? "B" : "A"}` },
    });
    const stateRes = await fetch(`${door.url}/api/phone/state`, { headers: stateHeaders });
    // Not even a greeting: the door used to answer `GET /api/phone/hello` with
    // the vault's name to whoever could reach it, which put that name on a
    // tailnet peer's screen for the price of one unauthenticated request.
    const anonymousHello = await fetch(`${door.url}/api/phone/hello`);
    check(
      "auth is required",
      noCookie.status === 401 &&
        badCookie.status === 401 &&
        anonymousHello.status === 401 &&
        stateRes.status === 200,
      `none ${noCookie.status} / tampered ${badCookie.status} / hello ${anonymousHello.status} / cookie ${stateRes.status}`,
    );

    // 5b — a row planted in the vault is a list entry, not a phone. Anything
    // that can write one file in the vault could add a device whose tokenHash
    // is the hash of a secret it chose; the machine record the pairing wrote is
    // the half it cannot write, so the cookie buys nothing.
    const plantedId = randomUUID();
    const plantedSecret = "planted-secret-chosen-by-its-author";
    await must(
      "plant a device",
      mod.addPhoneDevice(root, {
        id: plantedId,
        name: "Planted",
        tokenHash: createHash("sha256").update(plantedSecret).digest("hex"),
      }),
    );
    const plantedHeaders = { Cookie: `${plantedId}.${plantedSecret}` };
    const plantedState = await fetch(`${door.url}/api/phone/state`, {
      headers: plantedHeaders,
    });
    const plantedStudio = await fetch(`${door.url}/api/phone/studio`, {
      headers: plantedHeaders,
    });
    const plantedApprove = await fetch(
      `${door.url}/api/phone/decisions/${randomUUID()}/resolve`,
      {
        method: "POST",
        headers: { Origin: origin, "Content-Type": "application/json", ...plantedHeaders },
        body: JSON.stringify({ resolution: "approved" }),
      },
    );
    await must("unplant the device", mod.removePhoneDevice(root, plantedId));
    check(
      "a planted vault row is not a phone",
      plantedState.status === 401 &&
        plantedStudio.status === 401 &&
        plantedApprove.status === 401,
      `state ${plantedState.status} / studio ${plantedStudio.status} / approve ${plantedApprove.status}`,
    );

    // 6 — a draft arrives as a file, not a transaction; a retry is the same one.
    const today = todayIso();
    const draftBody = {
      clientId: randomUUID(),
      text: "R85 Pick n Pay food",
      captureDate: today,
      capturedAt: new Date().toISOString(),
    };
    const first = await api(door, origin, "/drafts", {
      method: "POST",
      headers: stateHeaders,
      body: JSON.stringify(draftBody),
    });
    const second = await api(door, origin, "/drafts", {
      method: "POST",
      headers: stateHeaders,
      body: JSON.stringify(draftBody),
    });
    const tooLong = await api(door, origin, "/drafts", {
      method: "POST",
      headers: stateHeaders,
      body: JSON.stringify({ ...draftBody, clientId: randomUUID(), text: "x".repeat(501) }),
    });
    const draftFile = await must("read door draft", mod.readPhoneDraft(root, draftBody.clientId));
    const resolvedBody = {
      clientId: randomUUID(),
      text: "coffee",
      captureDate: today,
      capturedAt: new Date().toISOString(),
    };
    await api(door, origin, "/drafts", {
      method: "POST",
      headers: stateHeaders,
      body: JSON.stringify(resolvedBody),
    });
    await must(
      "resolve door draft",
      mod.resolvePhoneDraft(root, resolvedBody.clientId, {
        status: "posted",
        rowId: "row-door",
        receipt: "receipt-door",
      }),
    );
    const reResolved = await api(door, origin, "/drafts", {
      method: "POST",
      headers: stateHeaders,
      body: JSON.stringify(resolvedBody),
    });
    const reResolvedBody = await reResolved.json();
    check(
      "drafts arrive without a transaction",
      first.status === 201 &&
        second.status === 200 &&
        draftFile.status === "pending" &&
        tooLong.status === 400 &&
        reResolved.status === 409 &&
        reResolvedBody.error === "already_resolved",
      `first ${first.status} / second ${second.status} / status ${draftFile.status} / long ${tooLong.status} / resolved ${reResolved.status}`,
    );

    // 7 — the state is the whole surface and nothing more. Read it after the
    // draft landed, so the pending list is this device's one draft.
    const freshState = await fetch(`${door.url}/api/phone/state`, { headers: stateHeaders });
    const stateBody = await freshState.json();
    const keys = Object.keys(stateBody).sort().join(",");
    const stateText = JSON.stringify(stateBody);
    check(
      "state carries only the surface",
      keys ===
        [
          "apiVersion",
          "device",
          "limits",
          "metric",
          "metricUnavailable",
          "pending",
          "resolved",
          "serverTime",
          "vaultName",
        ].join(",") &&
        !/"amount"|"payee"|"doctrine"|"documents"|"databases"|"rows"/.test(stateText) &&
        stateBody.pending.length === 1,
      `keys ${keys} / pending ${stateBody.pending?.length} / leaked ${/"amount"|"payee"|"doctrine"|"documents"|"databases"|"rows"/.test(stateText)}`,
    );

    // The live work is a separate authed read. It is not folded into /state,
    // and chat without a companion handler does not pretend to answer.
    const studioDenied = await fetch(`${door.url}/api/phone/studio`);
    const studioRes = await fetch(`${door.url}/api/phone/studio`, { headers: stateHeaders });
    const studioBody = studioRes.ok ? await studioRes.json() : null;
    const chatDenied = await api(door, origin, "/chat", {
      method: "POST",
      headers: stateHeaders,
      body: JSON.stringify({ clientId: randomUUID(), text: "hello" }),
    });
    check(
      "studio is a separate authed read",
      studioDenied.status === 401 &&
        studioRes.status === 200 &&
        Array.isArray(studioBody?.decisions) &&
        Array.isArray(studioBody?.goals) &&
        Array.isArray(studioBody?.projects) &&
        Array.isArray(studioBody?.tasks) &&
        typeof studioBody?.readAt === "string" &&
        !stateText.includes("\"decisions\""),
      `denied ${studioDenied.status} / studio ${studioRes.status} / readAt ${studioBody?.readAt}`,
    );
    check(
      "chat without a handler does not answer",
      chatDenied.status === 503 &&
        (await chatDenied.json()).error === "companion_unavailable",
      `chat ${chatDenied.status}`,
    );

    // 8 — CSRF: a foreign origin, a missing origin, and a non-JSON body.
    const foreign = await api(door, "http://evil.example", "/drafts", {
      method: "POST",
      headers: stateHeaders,
      body: JSON.stringify(draftBody),
    });
    const missingOrigin = await rawRequest({
      port: door.port,
      method: "POST",
      path: "/api/phone/drafts",
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify(draftBody),
    });
    const options = await rawRequest({
      port: door.port,
      method: "OPTIONS",
      path: "/api/phone/drafts",
      headers: { Origin: origin },
    });
    const notJson = await rawRequest({
      port: door.port,
      method: "POST",
      path: "/api/phone/drafts",
      headers: { Cookie: cookie, Origin: origin, "Content-Type": "text/plain" },
      body: JSON.stringify(draftBody),
    });
    check(
      "csrf is refused",
      foreign.status === 403 &&
        missingOrigin.status === 403 &&
        options.status === 405 &&
        notJson.status === 415,
      `foreign ${foreign.status} / missing ${missingOrigin.status} / options ${options.status} / notJson ${notJson.status}`,
    );

    // 9 — the cap, then unpair.
    let queued = 1;
    while (queued < 100) {
      const res = await api(door, origin, "/drafts", {
        method: "POST",
        headers: stateHeaders,
        body: JSON.stringify({
          clientId: randomUUID(),
          text: "queue filler",
          captureDate: today,
          capturedAt: new Date().toISOString(),
        }),
      });
      if (res.status !== 201 && res.status !== 200) break;
      queued += 1;
    }
    const over = await api(door, origin, "/drafts", {
      method: "POST",
      headers: stateHeaders,
      body: JSON.stringify({
        clientId: randomUUID(),
        text: "one too many",
        captureDate: today,
        capturedAt: new Date().toISOString(),
      }),
    });
    check(
      "queue_full is a 409",
      over.status === 409 && (await over.json()).error === "queue_full",
      `over ${over.status}`,
    );

    const devicesBeforeUnpair = await must("read devices before unpair", mod.readPhoneDevices(root));
    const unpair = await api(door, origin, "/unpair", {
      method: "POST",
      headers: stateHeaders,
      body: "{}",
    });
    const revokedState = await fetch(`${door.url}/api/phone/state`, { headers: stateHeaders });
    const devicesAfter = await must("read devices after", mod.readPhoneDevices(root));
    const removed = !devicesAfter.some((device) => device.id === pairBody.deviceId);
    check(
      "unpair revokes",
      unpair.status === 200 &&
        /Max-Age=0/.test(unpair.headers.get("set-cookie") ?? "") &&
        revokedState.status === 401 &&
        removed &&
        devicesAfter.length === devicesBeforeUnpair.length - 1,
      `unpair ${unpair.status} / revoked ${revokedState.status} / devices ${devicesBeforeUnpair.length}→${devicesAfter.length} / removed ${removed}`,
    );

    return { door };
  } finally {
    await door.close();
  }
}

async function serviceLeg(mod) {
  const root = await makeVault(mod, SERVICE_VAULT, { kit: false, name: "Phone service" });
  const staticDir = makeStaticDir();
  const port = await freePort();

  mod.configurePhoneFromE2e({
    enabled: true,
    port,
    publicOrigin: `http://127.0.0.1:${port}`,
    staticDir,
  });
  await mod.startPhoneForVault(root);
  const up = await mod.getPhoneState();
  await mod.stopPhone();
  const down = await mod.getPhoneState();

  // The same port, already taken: the failure is recorded for Settings and the
  // rest of the app is untouched.
  const blocker = net.createServer();
  await new Promise((resolve, reject) => {
    blocker.once("error", reject);
    blocker.listen(port, "127.0.0.1", resolve);
  });
  await mod.startPhoneForVault(root);
  const blocked = await mod.getPhoneState();
  await mod.stopPhone();
  await new Promise((resolve) => blocker.close(resolve));

  // Off means off: no listener at all, not a listener nobody paired with.
  mod.configurePhoneFromE2e({ enabled: false });
  await mod.startPhoneForVault(root);
  const off = await mod.getPhoneState();
  mod.configurePhoneFromE2e(null);
  await mod.stopPhone();

  check(
    "the door lives with the vault",
    up.doorUrl !== "" &&
      down.doorUrl === "" &&
      blocked.error !== null &&
      blocked.doorUrl === "" &&
      off.enabled === false &&
      off.doorUrl === "",
    `up ${up.doorUrl} / down ${down.doorUrl} / blocked ${blocked.error} / off ${off.enabled}:${off.doorUrl}`,
  );
}

function instructionsLeg(mod) {
  const base = {
    domainName: null,
    domainSlug: null,
    aboutMe: "",
    locked: false,
    vaultOpen: true,
  };
  const none = mod.buildInstructions(base);

  const oneId = randomUUID();
  const text = 'R85 "food"\nlate';
  const one = mod.buildInstructions({
    ...base,
    phoneDrafts: [{ clientId: oneId, text, captureDate: "2026-10-25" }],
  });

  const many = mod.buildInstructions({
    ...base,
    phoneDrafts: Array.from({ length: 11 }, (_, index) => ({
      clientId: randomUUID(),
      text: `draft ${index}`,
      captureDate: "2026-10-25",
    })),
  });

  check(
    "instructions omit drafts when there are none",
    !none.includes("## Phone drafts"),
    `block present ${none.includes("## Phone drafts")}`,
  );
  check(
    "instructions list drafts and their rule",
    one.includes("## Phone drafts") &&
      one.includes(`clientId=${oneId}`) &&
      one.includes(JSON.stringify(text)) &&
      one.includes("2026-10-25") &&
      one.includes("Do not post a draft unless the operator confirms it in this chat"),
    `block ${one.includes("## Phone drafts")} / id ${one.includes(`clientId=${oneId}`)} / text ${one.includes(JSON.stringify(text))}`,
  );
  check(
    "instructions cap at ten",
    (many.match(/clientId=/g) ?? []).length === 10 && many.includes("and 1 more"),
    `ids ${(many.match(/clientId=/g) ?? []).length} / more ${many.includes("and 1 more")}`,
  );
}

async function doorV2Leg(mod) {
  const root = await makeVault(mod, DOOR_V2_VAULT, { kit: false, name: "Phone door v2" });
  const staticDir = makeStaticDir();
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const machine = mod.createPhoneMachineDevices(
    path.join(userDataDir, `phone-machine-v2-${stamp}.json`),
  );

  // Local loopback HTTP digital twin for `/audio/transcriptions` (never a live account).
  let twinHits = 0;
  const twinServer = http.createServer((req, res) => {
    if (req.method === "POST" && req.url === "/v1/audio/transcriptions") {
      twinHits += 1;
      req.resume();
      req.on("end", () => {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ text: "Call the architect tomorrow morning about the timber spec." }));
      });
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((resolve) => twinServer.listen(0, "127.0.0.1", resolve));
  const twinPort = twinServer.address().port;
  const twinBaseUrl = `http://127.0.0.1:${twinPort}/v1`;

  // In-memory multi-chat handler backed by the real vault session journal on disk.
  const chatSessions = new Map([
    ["sess-alpha", { id: "sess-alpha", title: "Weekly planning", harness: "pi", updatedAt: new Date().toISOString() }],
  ]);
  const chatRuns = new Map();
  let chatSeq = 1;

  const chatHandler = {
    async send(input) {
      return { ok: true, reply: `echo:${input.text}` };
    },
    async history() {
      return { ok: true, messages: [] };
    },
    async listChats() {
      const rows = [];
      for (const s of chatSessions.values()) {
        const journal = await mod.readJournal(root, s.id);
        const turns = journal.ok ? journal.value.turns : [];
        const last = turns[turns.length - 1];
        rows.push({
          id: s.id,
          title: s.title,
          updatedAt: s.updatedAt,
          harness: s.harness,
          pendingDecisionCount: 0,
          lastPreview: last?.answer?.text ?? last?.user?.text ?? null,
        });
      }
      return { ok: true, value: rows };
    },
    async createChat(title) {
      const id = `sess-phone-${chatSeq++}`;
      const row = { id, title: title || "New chat", harness: "pi", updatedAt: new Date().toISOString() };
      chatSessions.set(id, row);
      return { ok: true, value: { id, title: row.title, harness: "pi" } };
    },
    async readThread(sessionId) {
      const journal = await mod.readJournal(root, sessionId);
      const turns = journal.ok
        ? journal.value.turns.map((t) => ({
            turnId: t.turnId,
            outcome: t.outcome,
            settledAt: new Date(t.settledAt).toISOString(),
            userText: t.user.text,
            answerText: t.answer?.text ?? null,
            tools: t.tools,
            decisionIds: t.decisionIds,
          }))
        : [];
      const messages = [];
      for (const t of turns) {
        messages.push({ role: "user", text: t.userText, at: t.settledAt });
        if (t.answerText) messages.push({ role: "assistant", text: t.answerText, at: t.settledAt });
      }
      return {
        ok: true,
        value: {
          sessionId,
          title: chatSessions.get(sessionId)?.title ?? null,
          harness: "pi",
          status: turns.length > 0 ? "ready" : "empty",
          turns,
          messages,
          pendingDecisions: [],
        },
      };
    },
    async sendTurn(sessionId, input, onStream) {
      const reply = `Handled on phone: ${input.text}`;
      onStream?.({ type: "accepted", clientId: input.clientId, sessionId });
      onStream?.({ type: "delta", text: "Handled on phone: " });
      onStream?.({ type: "tool", name: "list_tasks" });
      onStream?.({ type: "delta", text: input.text });
      await mod.appendJournalRecord(
        root,
        sessionId,
        {
          kind: "turn",
          turnId: input.clientId,
          outcome: "done",
          startedAt: Date.now(),
          settledAt: Date.now(),
          user: { text: input.text },
          answer: { text: reply },
          tools: [{ name: "list_tasks" }],
        },
        { harness: "pi", title: chatSessions.get(sessionId)?.title ?? "Chat" },
      );
      const run = {
        clientId: input.clientId,
        sessionId,
        status: "done",
        reply,
        error: null,
        decisionIds: [],
        updatedAt: new Date().toISOString(),
      };
      chatRuns.set(`${sessionId}:${input.clientId}`, run);
      onStream?.({ type: "done", reply, decisionIds: [] });
      return { ok: true, reply, decisionIds: [] };
    },
    runState(sessionId, clientId) {
      return chatRuns.get(`${sessionId}:${clientId}`) ?? null;
    },
  };

  const voiceModelsDir = path.join(path.dirname(root), "voice-models");
  fs.mkdirSync(voiceModelsDir, { recursive: true });
  const voiceBackboneBytes = Buffer.from("NEUTTS-BACKBONE-TEST-PAYLOAD-0123456789ABCDEF");
  const voiceBackboneSha = createHash("sha256").update(voiceBackboneBytes).digest("hex");
  fs.writeFileSync(path.join(voiceModelsDir, "neutts-backbone-q8_0.gguf"), voiceBackboneBytes);
  fs.writeFileSync(path.join(voiceModelsDir, "secret.txt"), "do-not-expose");
  fs.writeFileSync(path.join(path.dirname(root), "outside.txt"), "escape-attempt");

  mod.setPhoneTranscriptionE2eOverride({ baseUrl: twinBaseUrl, apiKey: "twin-key" });
  const created = await mod.createPhoneDoor({
    root,
    vaultName: "Phone door v2",
    staticDir,
    voiceModelsDir,
    port,
    publicOrigin: origin,
    pairingTtlMs: 60_000,
    machine,
    chat: chatHandler,
    transcribeAudio: (input) => mod.transcribeAudioViaApi(input),
  });
  if (!created.ok) throw new Error(`createPhoneDoor v2: ${created.error}`);
  const door = created.value;

  try {
    // 1 — Native Bearer pairing (no browser Origin, no cookie) + capabilities + planted rejection + revocation.
    const minted = door.mintPairingCode();
    if (!minted.ok) throw new Error(`mint v2: ${minted.error}`);
    const pairRes = await fetch(`${door.url}/api/phone/pair`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        code: minted.value.code,
        deviceName: "Pixel 9",
        clientType: "native",
      }),
    });
    const pairBody = await pairRes.json();
    const bearer = pairBody.token ?? "";
    const bearerHeaders = { Authorization: `Bearer ${bearer}` };
    const capRes = await fetch(`${door.url}/api/phone/capabilities`, { headers: bearerHeaders });
    const capBody = capRes.ok ? await capRes.json() : null;
    const noAuthCap = await fetch(`${door.url}/api/phone/capabilities`);

    const plantedId = randomUUID();
    const plantedSecret = "planted-bearer-secret";
    await must(
      "plant bearer device",
      mod.addPhoneDevice(root, {
        id: plantedId,
        name: "Planted native",
        tokenHash: createHash("sha256").update(plantedSecret).digest("hex"),
      }),
    );
    const plantedBearer = await fetch(`${door.url}/api/phone/capabilities`, {
      headers: { Authorization: `Bearer ${plantedId}.${plantedSecret}` },
    });
    await must("unplant bearer device", mod.removePhoneDevice(root, plantedId));

    check(
      "native bearer pairing and capabilities",
      pairRes.status === 200 &&
        !pairRes.headers.get("set-cookie") &&
        bearer.includes(".") &&
        capRes.status === 200 &&
        capBody?.apiVersion === 2 &&
        Array.isArray(capBody?.features) &&
        capBody.features.includes("notebox-upload") &&
        noAuthCap.status === 401 &&
        plantedBearer.status === 401,
      `pair ${pairRes.status} / cookie ${Boolean(pairRes.headers.get("set-cookie"))} / cap ${capRes.status}:${capBody?.apiVersion} / noAuth ${noAuthCap.status} / planted ${plantedBearer.status}`,
    );

    // 2 — Multi-chat listing, SSE streaming, run polling, and shared session journal readback.
    const listChatsRes = await fetch(`${door.url}/api/phone/chats`, { headers: bearerHeaders });
    const listChatsBody = await listChatsRes.json();
    const turnId = randomUUID();
    const sseRes = await fetch(`${door.url}/api/phone/chats/sess-alpha/messages`, {
      method: "POST",
      headers: {
        ...bearerHeaders,
        "Content-Type": "application/json",
        Accept: "text/event-stream",
      },
      body: JSON.stringify({ clientId: turnId, text: "Summarize today's focus" }),
    });
    const sseText = await sseRes.text();
    const runRes = await fetch(`${door.url}/api/phone/chats/sess-alpha/runs/${turnId}`, {
      headers: bearerHeaders,
    });
    const runBody = await runRes.json();
    const threadRes = await fetch(`${door.url}/api/phone/chats/sess-alpha`, {
      headers: bearerHeaders,
    });
    const threadBody = await threadRes.json();
    const diskJournal = await mod.readJournal(root, "sess-alpha");
    check(
      "v2 multi-chat journal and sse stream",
      listChatsRes.status === 200 &&
        listChatsBody.chats.some((c) => c.id === "sess-alpha") &&
        sseRes.status === 200 &&
        /text\/event-stream/.test(sseRes.headers.get("content-type") ?? "") &&
        sseText.includes("event: delta") &&
        sseText.includes("event: tool") &&
        sseText.includes("event: done") &&
        runRes.status === 200 &&
        runBody.run?.status === "done" &&
        threadRes.status === 200 &&
        threadBody.thread?.turns?.length === 1 &&
        diskJournal.ok &&
        diskJournal.value.turns.length === 1,
      `chats ${listChatsBody.chats?.length} / sse ${sseRes.status} / run ${runBody.run?.status} / journalTurns ${diskJournal.ok ? diskJournal.value.turns.length : -1}`,
    );

    // 3 — Notebox capture, idempotent retry, triage PATCH, promote to task & companion.
    const nbClientId = randomUUID();
    const nbCreate1 = await fetch(`${door.url}/api/phone/notebox`, {
      method: "POST",
      headers: { ...bearerHeaders, "Content-Type": "application/json" },
      body: JSON.stringify({ clientId: nbClientId, body: "Research solar battery sizing for cabin" }),
    });
    const nbBody1 = await nbCreate1.json();
    const nbCreate2 = await fetch(`${door.url}/api/phone/notebox`, {
      method: "POST",
      headers: { ...bearerHeaders, "Content-Type": "application/json" },
      body: JSON.stringify({ clientId: nbClientId, body: "Research solar battery sizing for cabin" }),
    });
    const nbBody2 = await nbCreate2.json();
    const signalId = nbBody1.item?.id;
    const nbPatch = await fetch(`${door.url}/api/phone/notebox/${encodeURIComponent(signalId)}`, {
      method: "PATCH",
      headers: { ...bearerHeaders, "Content-Type": "application/json" },
      body: JSON.stringify({ status: "triaged", priority: "high" }),
    });
    const nbPatchBody = await nbPatch.json();
    const nbPromoteTask = await fetch(
      `${door.url}/api/phone/notebox/${encodeURIComponent(signalId)}/promote`,
      {
        method: "POST",
        headers: { ...bearerHeaders, "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "task", column: "today" }),
      },
    );
    const nbPromoteTaskBody = await nbPromoteTask.json();
    const nbPromoteComp = await fetch(
      `${door.url}/api/phone/notebox/${encodeURIComponent(signalId)}/promote`,
      {
        method: "POST",
        headers: { ...bearerHeaders, "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "companion", intent: "knowledge" }),
      },
    );
    const nbPromoteCompBody = await nbPromoteComp.json();
    check(
      "v2 notebox capture, triage, and promote",
      nbCreate1.status === 201 &&
        nbCreate2.status === 200 &&
        nbBody2.created === false &&
        nbBody2.item?.id === signalId &&
        nbPatch.status === 200 &&
        nbPatchBody.item?.status === "triaged" &&
        nbPatchBody.item?.priority === "high" &&
        nbPromoteTask.status === 201 &&
        Boolean(nbPromoteTaskBody.taskId) &&
        nbPromoteComp.status === 201 &&
        Boolean(nbPromoteCompBody.sessionId) &&
        String(nbPromoteCompBody.prompt ?? "").includes("Decisions"),
      `create ${nbCreate1.status}/${nbCreate2.status} / patch ${nbPatch.status}:${nbPatchBody.item?.status} / task ${nbPromoteTask.status} / comp ${nbPromoteComp.status}`,
    );

    // 4 — Voice audio upload (minimal valid WAV) + loopback API transcription twin + active-content refusal.
    const wav = Buffer.alloc(48);
    wav.write("RIFF", 0, "ascii");
    wav.writeUInt32LE(40, 4);
    wav.write("WAVE", 8, "ascii");
    wav.write("fmt ", 12, "ascii");
    wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(1, 20);
    wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(16000, 24);
    wav.writeUInt32LE(32000, 28);
    wav.writeUInt16LE(2, 32);
    wav.writeUInt16LE(16, 34);
    wav.write("data", 36, "ascii");
    wav.writeUInt32LE(4, 40);

    const audioClientId = randomUUID();
    const uploadUrl = `${door.url}/api/phone/notebox/upload?clientId=${audioClientId}&filename=walk.wav&transcribe=true`;
    const up1 = await fetch(uploadUrl, {
      method: "POST",
      headers: { ...bearerHeaders, "Content-Type": "audio/wav" },
      body: wav,
    });
    const up1Body = await up1.json();
    const up2 = await fetch(uploadUrl, {
      method: "POST",
      headers: { ...bearerHeaders, "Content-Type": "audio/wav" },
      body: wav,
    });
    const up2Body = await up2.json();

    // Active-content upload must be refused.
    const badUpload = await fetch(
      `${door.url}/api/phone/notebox/upload?clientId=${randomUUID()}&filename=payload.js`,
      {
        method: "POST",
        headers: { ...bearerHeaders, "Content-Type": "text/plain" },
        body: Buffer.from("alert(1)"),
      },
    );

    // Wait briefly for the background loopback transcription twin to settle.
    let transcribedItem = null;
    for (let attempt = 0; attempt < 30; attempt += 1) {
      const listRes = await fetch(`${door.url}/api/phone/notebox`, { headers: bearerHeaders });
      const listBody = await listRes.json();
      const found = (listBody.items ?? []).find((row) => row.id === up1Body.item?.id);
      if (found && found.transcriptionStatus === "done") {
        transcribedItem = found;
        break;
      }
      await new Promise((r) => setTimeout(r, 50));
    }

    check(
      "v2 voice upload and api transcription twin",
      up1.status === 201 &&
        up2.status === 200 &&
        up2Body.created === false &&
        badUpload.status === 400 &&
        twinHits === 1 &&
        transcribedItem?.transcriptionStatus === "done" &&
        transcribedItem?.body?.includes("timber spec") &&
        transcribedItem?.attachment?.kind === "file" &&
        transcribedItem?.attachment?.isAudio === true,
      `up ${up1.status}/${up2.status} / bad ${badUpload.status} / twinHits ${twinHits} / status ${transcribedItem?.transcriptionStatus} / isAudio ${transcribedItem?.attachment?.isAudio}`,
    );

    // 4b — Remote Notebox attachment playback: full read, Range 206, 401 unauthed, 404 on text-only.
    const audioSignalId = up1Body.item?.id;
    const attUnauthed = await fetch(
      `${door.url}/api/phone/notebox/${encodeURIComponent(audioSignalId)}/attachment`,
    );
    const attFull = await fetch(
      `${door.url}/api/phone/notebox/${encodeURIComponent(audioSignalId)}/attachment`,
      { headers: bearerHeaders },
    );
    const attFullBytes = Buffer.from(await attFull.arrayBuffer());
    const attRange = await fetch(
      `${door.url}/api/phone/notebox/${encodeURIComponent(audioSignalId)}/attachment`,
      { headers: { ...bearerHeaders, Range: "bytes=0-15" } },
    );
    const attRangeBytes = Buffer.from(await attRange.arrayBuffer());
    const attTextOnly = await fetch(
      `${door.url}/api/phone/notebox/${encodeURIComponent(signalId)}/attachment`,
      { headers: bearerHeaders },
    );
    check(
      "v2 notebox attachment read and range",
      attUnauthed.status === 401 &&
        attFull.status === 200 &&
        /audio\/wav/.test(attFull.headers.get("content-type") ?? "") &&
        attFull.headers.get("accept-ranges") === "bytes" &&
        attFull.headers.get("x-content-type-options") === "nosniff" &&
        attFullBytes.equals(wav) &&
        attRange.status === 206 &&
        attRange.headers.get("content-range") === `bytes 0-15/${wav.length}` &&
        attRangeBytes.equals(wav.subarray(0, 16)) &&
        attTextOnly.status === 404,
      `unauthed ${attUnauthed.status} / full ${attFull.status}:${attFullBytes.length} / range ${attRange.status}:${attRangeBytes.length} / textOnly ${attTextOnly.status}`,
    );

    // 5 — Today & this week board: add task, read lanes, handover to agent, mark done, then revoke Bearer.
    const taskClientId = randomUUID();
    const addTask1 = await fetch(`${door.url}/api/phone/tasks`, {
      method: "POST",
      headers: { ...bearerHeaders, "Content-Type": "application/json" },
      body: JSON.stringify({
        clientId: taskClientId,
        title: "Book dentist appointment",
        column: "today",
      }),
    });
    const addTask1Body = await addTask1.json();
    const addTask2 = await fetch(`${door.url}/api/phone/tasks`, {
      method: "POST",
      headers: { ...bearerHeaders, "Content-Type": "application/json" },
      body: JSON.stringify({
        clientId: taskClientId,
        title: "Book dentist appointment",
        column: "today",
      }),
    });
    const addTask2Body = await addTask2.json();
    const weekTask = await fetch(`${door.url}/api/phone/tasks`, {
      method: "POST",
      headers: { ...bearerHeaders, "Content-Type": "application/json" },
      body: JSON.stringify({
        clientId: randomUUID(),
        title: "Review quarterly budget",
        column: "this-week",
      }),
    });
    const todayBefore = await (
      await fetch(`${door.url}/api/phone/today`, { headers: bearerHeaders })
    ).json();
    const handoverRes = await fetch(
      `${door.url}/api/phone/tasks/${encodeURIComponent(addTask1Body.taskId)}/handover`,
      {
        method: "POST",
        headers: { ...bearerHeaders, "Content-Type": "application/json" },
        body: JSON.stringify({ autoSend: false }),
      },
    );
    const handoverBody = await handoverRes.json();
    const completeRes = await fetch(
      `${door.url}/api/phone/tasks/${encodeURIComponent(addTask1Body.taskId)}/complete`,
      {
        method: "POST",
        headers: { ...bearerHeaders, "Content-Type": "application/json" },
        body: JSON.stringify({}),
      },
    );
    const todayAfter = await (
      await fetch(`${door.url}/api/phone/today`, { headers: bearerHeaders })
    ).json();

    // 5b — Authenticated on-device voice models manifest, Range streaming, and strict allowlist.
    const vmUnauthManifest = await fetch(`${door.url}/api/phone/voice-models/manifest.json`);
    const vmUnauthFile = await fetch(`${door.url}/api/phone/voice-models/neutts-backbone-q8_0.gguf`);
    const vmManifestRes = await fetch(`${door.url}/api/phone/voice-models/manifest.json`, {
      headers: bearerHeaders,
    });
    const vmManifest = vmManifestRes.ok ? await vmManifestRes.json() : null;
    const vmHeadRes = await fetch(`${door.url}/api/phone/voice-models/neutts-backbone-q8_0.gguf`, {
      method: "HEAD",
      headers: bearerHeaders,
    });
    const vmFullRes = await fetch(`${door.url}/api/phone/voice-models/neutts-backbone-q8_0.gguf`, {
      headers: bearerHeaders,
    });
    const vmFullBytes = Buffer.from(await vmFullRes.arrayBuffer());
    const vmRangeRes = await fetch(`${door.url}/api/phone/voice-models/neutts-backbone-q8_0.gguf`, {
      headers: { ...bearerHeaders, Range: "bytes=0-14" },
    });
    const vmRangeBytes = Buffer.from(await vmRangeRes.arrayBuffer());
    const vmSecretRes = await fetch(`${door.url}/api/phone/voice-models/secret.txt`, {
      headers: bearerHeaders,
    });
    const vmMissingRes = await fetch(`${door.url}/api/phone/voice-models/neutts-decoder-q8_0.gguf`, {
      headers: bearerHeaders,
    });
    const vmEscapeRes = await fetch(`${door.url}/api/phone/voice-models/..%2Foutside.txt`, {
      headers: bearerHeaders,
    });

    check(
      "v2 voice models manifest, range, and allowlist",
      Array.isArray(capBody?.features) &&
        capBody.features.includes("voice-models") &&
        vmUnauthManifest.status === 401 &&
        vmUnauthFile.status === 401 &&
        vmManifestRes.status === 200 &&
        vmManifest?.files?.["neutts-backbone-q8_0.gguf"]?.sha256 === voiceBackboneSha &&
        vmManifest?.files?.["neutts-backbone-q8_0.gguf"]?.bytes === voiceBackboneBytes.byteLength &&
        vmManifest?.files?.["secret.txt"] === undefined &&
        vmHeadRes.status === 200 &&
        vmHeadRes.headers.get("accept-ranges") === "bytes" &&
        vmFullRes.status === 200 &&
        vmFullBytes.equals(voiceBackboneBytes) &&
        vmRangeRes.status === 206 &&
        vmRangeRes.headers.get("content-range") === `bytes 0-14/${voiceBackboneBytes.byteLength}` &&
        vmRangeBytes.equals(voiceBackboneBytes.subarray(0, 15)) &&
        vmSecretRes.status === 404 &&
        vmMissingRes.status === 404 &&
        vmEscapeRes.status === 404,
      `cap=${capBody?.features?.includes("voice-models")} unauth=${vmUnauthManifest.status}/${vmUnauthFile.status} manifest=${vmManifestRes.status} head=${vmHeadRes.status} full=${vmFullRes.status} range=${vmRangeRes.status} blocked=${vmSecretRes.status}/${vmMissingRes.status}/${vmEscapeRes.status}`,
    );

    // 6 — A locked/archived area is invisible to the phone: its tasks and
    // Notebox items drop out of Today/Studio/Notebox, and completing, handing
    // over or patching one answers 404.
    await must("unlock career", mod.unlockDomain(root, "career"));
    const careerProject = await must(
      "career project",
      mod.projectCreate(root, { title: "Career plan", domainSlug: "career" }),
    );
    const careerTaskRes = await fetch(`${door.url}/api/phone/tasks`, {
      method: "POST",
      headers: { ...bearerHeaders, "Content-Type": "application/json" },
      body: JSON.stringify({
        clientId: randomUUID(),
        title: "Draft career plan",
        column: "today",
        domainSlug: "career",
      }),
    });
    const careerTask = await careerTaskRes.json();
    const careerProjectTaskRes = await fetch(`${door.url}/api/phone/tasks`, {
      method: "POST",
      headers: { ...bearerHeaders, "Content-Type": "application/json" },
      body: JSON.stringify({
        clientId: randomUUID(),
        title: "Update CV for career plan",
        column: "today",
        projectId: careerProject.id,
      }),
    });
    const careerProjectTask = await careerProjectTaskRes.json();
    const careerNoteboxRes = await fetch(`${door.url}/api/phone/notebox`, {
      method: "POST",
      headers: { ...bearerHeaders, "Content-Type": "application/json" },
      body: JSON.stringify({
        clientId: randomUUID(),
        body: "Career note that must not surface after the area is archived",
        domainSlug: "career",
      }),
    });
    const careerNotebox = await careerNoteboxRes.json();
    await must("archive career", mod.archiveDomain(root, "career"));

    const todayLocked = await (
      await fetch(`${door.url}/api/phone/today`, { headers: bearerHeaders })
    ).json();
    const studioLocked = await (
      await fetch(`${door.url}/api/phone/studio`, { headers: bearerHeaders })
    ).json();
    const noteboxLocked = await (
      await fetch(`${door.url}/api/phone/notebox`, { headers: bearerHeaders })
    ).json();
    const completeLocked = await fetch(
      `${door.url}/api/phone/tasks/${encodeURIComponent(careerTask.taskId)}/complete`,
      {
        method: "POST",
        headers: { ...bearerHeaders, "Content-Type": "application/json" },
        body: JSON.stringify({}),
      },
    );
    const handoverLocked = await fetch(
      `${door.url}/api/phone/tasks/${encodeURIComponent(careerProjectTask.taskId)}/handover`,
      {
        method: "POST",
        headers: { ...bearerHeaders, "Content-Type": "application/json" },
        body: JSON.stringify({ autoSend: false }),
      },
    );
    const patchLocked = await fetch(
      `${door.url}/api/phone/notebox/${encodeURIComponent(careerNotebox.item?.id)}`,
      {
        method: "PATCH",
        headers: { ...bearerHeaders, "Content-Type": "application/json" },
        body: JSON.stringify({ status: "done" }),
      },
    );
    const mapAfterLocked = await must("map after locked", mod.loadMapState(root));
    const hiddenTaskIds = [careerTask.taskId, careerProjectTask.taskId];
    check(
      "v2 locked-area tasks and Notebox items are fenced from the phone",
      careerTaskRes.status === 201 &&
        careerProjectTaskRes.status === 201 &&
        careerNoteboxRes.status === 201 &&
        careerTask.taskId &&
        careerProjectTask.taskId &&
        careerNotebox.item?.id &&
        [...todayLocked.todayTasks, ...todayLocked.thisWeekTasks].every(
          (t) => !hiddenTaskIds.includes(t.id),
        ) &&
        studioLocked.tasks.every((t) => !hiddenTaskIds.includes(t.id)) &&
        noteboxLocked.items.every((row) => row.id !== careerNotebox.item?.id) &&
        completeLocked.status === 404 &&
        handoverLocked.status === 404 &&
        patchLocked.status === 404 &&
        mapAfterLocked.tasks.find((t) => t.id === careerTask.taskId)?.column === "today",
      `created ${careerTaskRes.status}/${careerProjectTaskRes.status}/${careerNoteboxRes.status} / complete ${completeLocked.status} / handover ${handoverLocked.status} / patch ${patchLocked.status}`,
    );

    await door.revokeDevice(pairBody.deviceId);
    const afterRevoke = await fetch(`${door.url}/api/phone/today`, { headers: bearerHeaders });

    check(
      "v2 today board, task complete, handover, and revoke",
      addTask1.status === 201 &&
        addTask2.status === 200 &&
        addTask2Body.created === false &&
        weekTask.status === 201 &&
        todayBefore.todayTasks.some((t) => t.id === addTask1Body.taskId) &&
        todayBefore.thisWeekTasks.some((t) => t.title === "Review quarterly budget") &&
        handoverRes.status === 201 &&
        String(handoverBody.title ?? "").includes("Book dentist appointment") &&
        String(handoverBody.brief ?? "").includes(addTask1Body.taskId) &&
        completeRes.status === 200 &&
        !todayAfter.todayTasks.some((t) => t.id === addTask1Body.taskId) &&
        afterRevoke.status === 401,
      `add ${addTask1.status}/${addTask2.status} / handover ${handoverRes.status} / complete ${completeRes.status} / revoked ${afterRevoke.status}`,
    );
  } finally {
    mod.setPhoneTranscriptionE2eOverride(null);
    await door.close();
    await new Promise((resolve) => twinServer.close(resolve));
  }
}

async function main() {
  fs.mkdirSync(artifactsDir, { recursive: true });
  pruneOldVaults();
  nativeTheme.themeSource = "dark";

  let report;
  const timeout = setTimeout(() => {
    console.error("phone-engine: timed out after 120s");
    app.exit(1);
  }, 120_000);

  try {
    const mod = await loadModules();
    const queued = await queueLeg(mod);
    await toolsLeg(mod, queued.root);
    await doorLeg(mod);
    await doorV2Leg(mod);
    await serviceLeg(mod);
    instructionsLeg(mod);
    await capLeg(mod);
    await corruptLeg(mod);
    await noKitLeg(mod);

    report = {
      ranAt: new Date().toISOString(),
      vault: queued.root,
      scenarios,
      failures,
      pass: failures.length === 0,
    };
  } catch (error) {
    report = {
      ranAt: new Date().toISOString(),
      scenarios,
      failures: [...failures, `threw: ${error instanceof Error ? error.message : String(error)}`],
      pass: false,
    };
  } finally {
    clearTimeout(timeout);
  }

  const reportFile = path.join(artifactsDir, "phone-engine.json");
  fs.writeFileSync(reportFile, `${JSON.stringify(report, null, 2)}\n`);

  const rows = (report.scenarios ?? []).map((s) => [s.pass ? "PASS" : "FAIL", s.name, s.detail ?? ""]);
  const header = ["", "scenario", "detail"];
  const widths = header.map((_, i) => Math.max(header[i].length, ...rows.map((r) => String(r[i]).length)));
  const format = (row) => row.map((cell, i) => String(cell).padEnd(widths[i])).join("  ");
  console.log(format(header));
  console.log(widths.map((w) => "-".repeat(w)).join("  "));
  for (const row of rows) console.log(format(row));
  console.log("");
  console.log(`report: ${reportFile}`);
  for (const failure of report.failures ?? []) console.log(`FAIL ${failure}`);
  console.log(report.pass ? "phone engine: PASS" : "phone engine: FAIL");

  app.exit(report.pass ? 0 : 1);
}

app.on("window-all-closed", () => {});

app
  .whenReady()
  .then(main)
  .catch((error) => {
    console.error(`phone-engine: ${error instanceof Error ? error.stack : error}`);
    app.exit(1);
  });
