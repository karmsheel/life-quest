import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { atomicWriteFile } from "./atomic-write.ts";
import { calendarDateFromParts } from "./calendar-date.ts";
import { appendLog } from "./log.ts";
import { deleteRow, getRow, listRows, upsertRow } from "./domain-databases.ts";
import { getAsset, parseAssetRef } from "./assets.ts";
import { isDomainLive, openLiveDomain } from "./area-fence.ts";
import { readRegistry } from "./domain-databases.ts";
import { ensureManualCapturesDatabase, listInstalledKits } from "./finance-kit.ts";
import { sanitisePayee } from "./payee.ts";
import {
  FINANCE_KIT_ID,
  FINANCE_DOMAIN_SLUG,
  FINANCE_DB_IDS,
  type Actor,
  type CaptureOutcome,
  type CaptureSource,
  type FinanceKitSettings,
  type ManualCaptureReconStatus,
  type Result,
} from "./types.ts";

// Re-export for tests and tools
export { FINANCE_DB_IDS, FINANCE_DOMAIN_SLUG };

const TRANSACTIONAL_TYPES = new Set(["checking", "credit", "cash", "other"]);

const INFLOW_WORDS = new Set([
  "received",
  "income",
  "salary",
  "refund",
  "got paid",
]);

interface ParsedUtterance {
  amount: number | null;
  currency: "ZAR" | "USD";
  date: string;
  payee: string | null;
  isInflow: boolean;
  accountNameHint: string | null;
}

function parseAmount(text: string): { amount: number | null; rest: string } {
  // Match R/ZAR/USD/$ followed by optional spaces and a number
  // Also handle a leading minus sign before the currency marker
  const patterns = [
    /-?\s*(?:ZAR|USD)\s+(\d+(?:\.\d+)?)/i,
    /-?\s*[\$R]\s*(\d+(?:\.\d+)?)/,
  ];

  for (const pat of patterns) {
    const m = text.match(pat);
    if (m) {
      const amount = parseFloat(m[1]);
      if (Number.isFinite(amount)) {
        // Remove the matched portion from text
        const rest = text.replace(m[0], " ").trim();
        // Check for leading minus before the matched portion
        const before = text.slice(0, text.indexOf(m[0])).trim();
        const hasMinus = before.endsWith("-") || m[0].startsWith("-");
        return { amount: hasMinus ? -amount : amount, rest };
      }
    }
  }
  return { amount: null, rest: text };
}

function parseCurrency(text: string): "ZAR" | "USD" {
  const upper = text.toUpperCase();
  if (/\bUSD\b/.test(upper) || /\$/.test(text)) return "USD";
  // R or ZAR → ZAR (default is ZAR too)
  return "ZAR";
}

const MONTH_NAMES: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

function expandYear(raw: string): number {
  const n = Number(raw);
  return raw.length <= 2 ? 2000 + n : n;
}

/** A numeric date in the sentence: 9/28/26, 28/09/2026, 2026.11.06. */
function parseNumericDate(text: string): string | null {
  const match = text.match(/\b(\d{1,4})[/.\-](\d{1,2})[/.\-](\d{1,4})\b/);
  if (!match) return null;
  const [a, b, c] = [Number(match[1]), Number(match[2]), match[3]!];
  // A four-digit first number is the year; otherwise the day/month order is
  // resolved by which number cannot be a month, and day-then-month when both
  // could be (South African order).
  if (match[1]!.length === 4) return calendarDateFromParts(Number(match[1]), Number(match[2]), Number(c));
  const year = expandYear(c);
  if (a > 12) return calendarDateFromParts(year, b, a);
  if (b > 12) return calendarDateFromParts(year, a, b);
  return calendarDateFromParts(year, b, a);
}

function monthIndex(name: string): number | null {
  return MONTH_NAMES[name.slice(0, 3).toLowerCase()] ?? null;
}

/** A month-name date: 28 Sep 2026, Sep 28, 2026, 28 September 2026. */
function parseMonthNameDate(text: string): string | null {
  const dayFirst = text.match(
    /\b(\d{1,2})\s+(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(\d{2,4})\b/i,
  );
  if (dayFirst) {
    const month = monthIndex(dayFirst[2]!);
    if (month) return calendarDateFromParts(expandYear(dayFirst[3]!), month, Number(dayFirst[1]));
  }
  const monthFirst = text.match(
    /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(\d{1,2}),?\s+(\d{2,4})\b/i,
  );
  if (monthFirst) {
    const month = monthIndex(monthFirst[1]!);
    if (month) return calendarDateFromParts(expandYear(monthFirst[3]!), month, Number(monthFirst[2]));
  }
  return null;
}

function parseDate(text: string, today: string): string {
  // Explicit YYYY-MM-DD wins
  const explicit = text.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (explicit) return explicit[1];

  const numeric = parseNumericDate(text);
  if (numeric) return numeric;
  const monthName = parseMonthNameDate(text);
  if (monthName) return monthName;

  if (/\byesterday\b/i.test(text)) {
    const d = new Date(today + "T00:00:00");
    d.setDate(d.getDate() - 1);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  return today;
}

function detectIsInflow(text: string): boolean {
  const lower = text.toLowerCase();
  for (const word of INFLOW_WORDS) {
    if (lower.includes(word)) return true;
  }
  return false;
}

function parsePayee(rest: string): string | null {
  // Clean up: remove "today", "yesterday", prepositions like "for", "from" at start
  let cleaned = rest
    .replace(/\btoday\b/gi, " ")
    .replace(/\byesterday\b/gi, " ")
    .replace(/\bfor\b/gi, " ")
    .replace(/\bfrom\b/gi, " ")
    .replace(/\bthe\b/gi, " ")
    .replace(/\bamount\b/gi, " ")
    .replace(/\bactually\b/gi, " ")
    .replace(/\bto\b/gi, " ")
    .trim();

  // Collapse whitespace
  cleaned = cleaned.replace(/\s+/g, " ").trim();
  return cleaned.length > 0 ? cleaned : null;
}

function parseAccountNameHint(
  text: string,
  accounts: Array<{ id: string; name: string; type: string; currency: string }>,
): string | null {
  const lower = text.toLowerCase();
  for (const acc of accounts) {
    if (acc.name && lower.includes(acc.name.toLowerCase())) {
      return acc.name;
    }
  }
  return null;
}

export function parseUtterance(
  text: string,
  today: string,
  accounts: Array<{ id: string; name: string; type: string; currency: string }>,
  homeCurrency: "ZAR" | "USD" = "ZAR",
): ParsedUtterance {
  const upper = text.toUpperCase();
  const hasUsd = upper.includes("USD") || text.includes("$");
  const currency = hasUsd ? "USD" : homeCurrency;

  const { amount, rest } = parseAmount(text);
  const date = parseDate(text, today);
  const isInflow = detectIsInflow(text);

  // For payee, use the rest after amount removal, plus clean up
  const payee = parsePayee(rest);
  const accountNameHint = parseAccountNameHint(text, accounts);

  return {
    amount,
    currency,
    date,
    payee,
    isInflow,
    accountNameHint,
  };
}

function selectAccount(
  parsed: ParsedUtterance,
  settings: FinanceKitSettings,
  accounts: Array<{ id: string; name: string; type: string; currency: string }>,
): { accountId: string | null; ask: string | null } {
  const currencyAccounts = accounts.filter(
    (a) => a.currency === parsed.currency,
  );
  const transactional = currencyAccounts.filter((a) =>
    TRANSACTIONAL_TYPES.has(a.type),
  );

  if (transactional.length === 0) {
    return {
      accountId: null,
      ask: `No transactional accounts in ${parsed.currency}.`,
    };
  }

  // 1. Named account in text
  if (parsed.accountNameHint) {
    const named = transactional.find(
      (a) => a.name.toLowerCase() === parsed.accountNameHint!.toLowerCase(),
    );
    if (named) return { accountId: named.id, ask: null };
  }

  // 2. Default capture account
  if (settings.defaultCaptureAccountId) {
    const def = transactional.find(
      (a) => a.id === settings.defaultCaptureAccountId,
    );
    if (def) return { accountId: def.id, ask: null };
  }

  // 3. Sole transactional account
  if (transactional.length === 1) {
    return { accountId: transactional[0].id, ask: null };
  }

  // 4. Ask
  const names = transactional.map((a) => a.name).join(", ");
  return {
    accountId: null,
    ask: `Which ${parsed.currency} account? ${names}.`,
  };
}

/**
 * The categoriser's keyword rules: a word the operator typed that the category
 * name itself does not contain. Without these, "petrol" and "meat" fell into
 * Uncategorized unless the sentence happened to name the category by hand.
 */
const CATEGORY_KEYWORD_RULES: Array<{ target: string; words: string[] }> = [
  { target: "Fuel", words: ["petrol", "fuel", "diesel", "garage", "engen", "shell", "sasol"] },
  { target: "Meat", words: ["meat", "butcher", "steak"] },
  { target: "Food", words: ["coffee"] },
];

function escapeKeyword(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function wordPresent(text: string, word: string): boolean {
  return new RegExp(`(?<![\\p{L}\\p{N}])${escapeKeyword(word)}(?![\\p{L}\\p{N}])`, "iu").test(text);
}

/**
 * A rule names a category by intent, and the operator may have named it more
 * precisely: "Food" has to reach "Food & Drink" without also reaching "Foodie
 * supplies". Exact name first, then a word-prefix.
 */
function ruleTargetCategory(
  target: string,
  categories: Array<{ id: string; name: string }>,
): string | null {
  const exact = categories.find(
    (c) => c.name && c.name.toLowerCase() === target.toLowerCase(),
  );
  if (exact) return exact.id;
  const prefix = new RegExp(`^${escapeKeyword(target)}(?![\\p{L}\\p{N}])`, "iu");
  const named = categories.find((c) => c.name && prefix.test(c.name));
  return named ? named.id : null;
}

function selectCategory(
  text: string,
  categories: Array<{ id: string; name: string }>,
): string {
  const lower = text.toLowerCase();
  // An explicitly named category is the operator's own choice and wins.
  for (const cat of [...categories].sort((a, b) => b.name.length - a.name.length)) {
    if (cat.name && lower.includes(cat.name.toLowerCase())) {
      return cat.id;
    }
  }
  for (const rule of CATEGORY_KEYWORD_RULES) {
    if (!rule.words.some((word) => wordPresent(text, word))) continue;
    const id = ruleTargetCategory(rule.target, categories);
    if (id) return id;
  }
  // Uncategorized
  const uncategorized = categories.find(
    (c) => c.name.toLowerCase() === "uncategorized",
  );
  return uncategorized ? uncategorized.id : "uncategorized";
}

/** The payee the operator's sentence should store: merchant or item only. */
function cleanPayee(
  raw: string | null,
  accounts: Array<{ id: string; name: string }>,
  categories: Array<{ id: string; name: string }>,
  categoryName: string | null,
): string | null {
  const result = sanitisePayee({
    raw,
    accountNames: accounts.map((a) => a.name),
    categoryNames: categories.map((c) => c.name),
    assignedCategoryName: categoryName,
  });
  return result.payee;
}

async function ensureUncategorized(
  root: string,
  categories: Array<{ id: string; name: string }>,
): Promise<string> {
  const existing = categories.find(
    (c) => c.name.toLowerCase() === "uncategorized",
  );
  if (existing) return existing.id;

  const id = "category-uncategorized";
  await upsertRow(root, FINANCE_DOMAIN_SLUG, FINANCE_DB_IDS.categories, {
    id,
    cells: { name: "Uncategorized" },
  });
  return id;
}

async function captureThreadPath(root: string): Promise<string | null> {
  const area = await openLiveDomain(root, FINANCE_DOMAIN_SLUG);
  if (!area.ok) return null;
  return path.join(area.value.paths.dataDir, "capture-threads.json");
}

async function readCaptureThreads(
  root: string,
): Promise<Record<string, string>> {
  try {
    const p = await captureThreadPath(root);
    if (!p) return {};
    const raw = await fs.readFile(p, "utf8");
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object") return parsed as Record<string, string>;
    return {};
  } catch {
    return {};
  }
}

async function writeCaptureThreads(
  root: string,
  threads: Record<string, string>,
): Promise<void> {
  const p = await captureThreadPath(root);
  if (!p) return;
  await fs.mkdir(path.dirname(p), { recursive: true });
  await atomicWriteFile(p, JSON.stringify(threads, null, 2) + "\n");
}

export function resolveAmount(
  parsed: ParsedUtterance,
  isInflow: boolean,
): number | null {
  if (parsed.amount === null) return null;
  const absAmount = Math.abs(parsed.amount);
  return isInflow ? absAmount : -absAmount;
}

/**
 * The `source_file` contract for a captured row, in one place.
 *
 * The shape half is what `checkDatabaseCells` already enforces for every `file`
 * column: the unified asset store's `asset:<uuid>` (what every new save writes)
 * or the legacy vault-relative path inside this domain's own file store, with
 * no ascent and no Windows separator. Either way the cited record must exist:
 * an asset must be a visible one held by the Finance area, so a receipt can
 * never point at another area's file or at bytes that were never stored.
 */
export async function isStoredReceiptPath(
  root: string,
  relPath: unknown,
): Promise<boolean> {
  if (typeof relPath !== "string" || relPath.length === 0) return false;
  const assetId = parseAssetRef(relPath);
  if (assetId) {
    const asset = await getAsset(root, assetId);
    if (!asset.ok || !asset.value.relPath) return false;
    return asset.value.areaSlugs.includes(FINANCE_DOMAIN_SLUG);
  }
  if (path.isAbsolute(relPath)) return false;
  if (relPath.includes("..") || relPath.includes("\\")) return false;
  if (!relPath.startsWith(`domains/${FINANCE_DOMAIN_SLUG}/data/files/`)) return false;
  try {
    const stat = await fs.stat(path.join(root, ...relPath.split("/")));
    return stat.isFile();
  } catch {
    return false;
  }
}

/**
 * Whether this vault can hold a receipt at all: the finance domain is live and
 * the Finance kit is installed. The capture path needs the same pair, so the
 * check lives in one place rather than being restated by each caller.
 */
export async function isReceiptStoreReady(root: string): Promise<boolean> {
  if (!(await isDomainLive(root, FINANCE_DOMAIN_SLUG))) return false;
  const kits = await listInstalledKits(root, FINANCE_DOMAIN_SLUG);
  return kits.ok && kits.value.includes(FINANCE_KIT_ID);
}

export async function captureUtterance(
  root: string,
  input: {
    text: string;
    today: string;
    /** Local YYYY-MM-DD when the capture was logged (defaults to `today`). */
    loggedOn?: string;
    threadId: string;
    actor: Actor;
    /** Origin of the capture ("phone", "chat", or "manual"). */
    source?: CaptureSource;
    /** Vault-relative path of the original this row came from. */
    sourceFile?: string | null;
    /**
     * The phone draft this capture resolves, when the operator confirmed one.
     * It rides into the log payload so the vault can say which draft became
     * this row; it also defaults `source` to `"phone"` when omitted.
     */
    phoneDraftId?: string | null;
  },
): Promise<Result<CaptureOutcome>> {
  const { text, today, threadId, actor } = input;
  const sourceFile = input.sourceFile ?? null;
  const phoneDraftId = input.phoneDraftId ?? null;
  const source: CaptureSource = input.source ?? (phoneDraftId ? "phone" : "chat");
  const loggedOn =
    typeof input.loggedOn === "string" && /^\d{4}-\d{2}-\d{2}$/.test(input.loggedOn)
      ? input.loggedOn
      : today;

  // Refuse before any row work: a row that cites an original which is not in the
  // vault is worse than no row at all, because nothing downstream can tell the
  // difference from a real one.
  if (sourceFile !== null && !(await isStoredReceiptPath(root, sourceFile))) {
    return { ok: false, error: "source_file must name a stored receipt" };
  }

  // Check kit installed + domain live
  const finArea = await openLiveDomain(root, FINANCE_DOMAIN_SLUG);
  if (!finArea.ok) return finArea;
  try {
    const registry = await readRegistry(finArea.value.paths.registry);
    if (!registry.installedKits.includes(FINANCE_KIT_ID)) {
      return { ok: false, error: "Install the Finance kit first" };
    }

    // Ensure the Manual captures inbox exists on upgraded vaults.
    const ensured = await ensureManualCapturesDatabase(root);
    if (!ensured.ok) return { ok: false, error: ensured.error };

    // Get settings
    const settings = registry.finance ?? {
      homeCurrency: "ZAR",
      usdZarRate: null,
      usdZarAsOf: null,
      defaultCaptureAccountId: null,
    };
    const homeCurrency = (settings.homeCurrency as "ZAR" | "USD") ?? "ZAR";

    // Load accounts (used for payee hygiene and optional receipt display —
    // manual captures are inbox notes, not ledger entries, so an account is not
    // required to log one).
    const accountsRes = await listRows(
      root,
      FINANCE_DOMAIN_SLUG,
      FINANCE_DB_IDS.accounts,
    );
    if (!accountsRes.ok) return { ok: false, error: accountsRes.error };
    const accounts = accountsRes.value.map((r) => ({
      id: r.id,
      name: (r.cells.name as string) ?? "",
      type: (r.cells.type as string) ?? "",
      currency: (r.cells.currency as string) ?? "ZAR",
    }));

    const categoriesRes = await listRows(
      root,
      FINANCE_DOMAIN_SLUG,
      FINANCE_DB_IDS.categories,
    );
    if (!categoriesRes.ok) return { ok: false, error: categoriesRes.error };
    let categories = categoriesRes.value.map((r) => ({
      id: r.id,
      name: (r.cells.name as string) ?? "",
    }));

    // Parse
    const parsed = parseUtterance(text, today, accounts, homeCurrency);
    if (parsed.amount === null) {
      return {
        ok: true,
        value: { posted: false, ask: "What amount?", rowId: null },
      };
    }

    const { accountId } = selectAccount(parsed, settings, accounts);

    // Ensure Uncategorized exists
    await ensureUncategorized(root, categories);
    // Reload categories to include newly-ensured uncategorized
    const refreshed = await listRows(
      root,
      FINANCE_DOMAIN_SLUG,
      FINANCE_DB_IDS.categories,
    );
    if (refreshed.ok) {
      categories = refreshed.value.map((r) => ({
        id: r.id,
        name: (r.cells.name as string) ?? "",
      }));
    }
    const categoryId = selectCategory(text, categories);
    const categoryName =
      categories.find((c) => c.id === categoryId)?.name ?? "Uncategorized";

    const amount = resolveAmount(parsed, parsed.isInflow);
    if (amount === null) {
      return {
        ok: true,
        value: { posted: false, ask: "What amount?", rowId: null },
      };
    }

    // Each capture is a new row in Manual captures (never finance:transactions,
    // and never a Decision). The thread file remembers only the latest for
    // undo/correct.
    const threads = await readCaptureThreads(root);
    const rowId = `capture-${randomUUID()}`;

    const accountName = accountId
      ? (accounts.find((a) => a.id === accountId)?.name ?? "")
      : "";
    // The payee stored and reported on the receipt is merchant or item only;
    // `description` preserves the operator's verbatim sentence.
    const payee = cleanPayee(parsed.payee, accounts, categories, categoryName);

    const cells = {
      date: parsed.date,
      amount,
      payee,
      description: text,
      category: categoryId,
      source,
      logged_on: loggedOn,
      recon_status: "unreconciled" as ManualCaptureReconStatus,
      matched_transaction: null,
      matched_amount: null,
      recon_note: null,
      reconciled_on: null,
      source_file: sourceFile,
    };

    const upserted = await upsertRow(
      root,
      FINANCE_DOMAIN_SLUG,
      FINANCE_DB_IDS.manualCaptures,
      { id: rowId, cells },
    );
    if (!upserted.ok) return { ok: false, error: upserted.error };

    // Update thread tracking
    threads[threadId] = rowId;
    await writeCaptureThreads(root, threads);

    const accountBit = accountName ? ` • ${accountName}` : "";
    const payeeBit = payee ? ` • ${payee}` : "";
    const receipt = `${amount < 0 ? "-" : ""}${Math.abs(amount)} ${parsed.currency} on ${parsed.date}${accountBit} • ${categoryName}${payeeBit} (Manual captures · unreconciled)`;

    // KAR-9: a posted capture is a vault write, so the life log records who wrote it.
    await appendLog(root, {
      domainSlug: FINANCE_DOMAIN_SLUG,
      type: "capture.posted",
      summary: `Captured ${receipt}`,
      payload: {
        databaseId: FINANCE_DB_IDS.manualCaptures,
        rowId,
        amount,
        currency: parsed.currency,
        date: parsed.date,
        accountName,
        categoryName,
        payee,
        source,
        reconStatus: "unreconciled",
        ...(phoneDraftId === null ? {} : { phoneDraftId }),
      },
      actor,
    });

    return {
      ok: true,
      value: {
        posted: true,
        rowId,
        receipt,
        amount,
        currency: parsed.currency,
        date: parsed.date,
        accountName,
        categoryName,
        payee,
        source,
        reconStatus: "unreconciled",
        databaseId: FINANCE_DB_IDS.manualCaptures,
      },
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export async function undoCapture(
  root: string,
  input: { threadId: string; actor: Actor },
): Promise<Result<CaptureOutcome>> {
  const threads = await readCaptureThreads(root);
  const rowId = threads[input.threadId];
  if (!rowId) {
    return { ok: false, error: "Nothing to undo" };
  }

  // Read the capture row first for receipt details
  const existing = await getRow(
    root,
    FINANCE_DOMAIN_SLUG,
    FINANCE_DB_IDS.manualCaptures,
    rowId,
  );
  let rowInfo: { amount: number; payee: string | null } | null = null;
  if (existing.ok && existing.value) {
    rowInfo = {
      amount: existing.value.cells.amount as number,
      payee: typeof existing.value.cells.payee === "string" ? existing.value.cells.payee : null,
    };
  }

  const del = await deleteRow(
    root,
    FINANCE_DOMAIN_SLUG,
    FINANCE_DB_IDS.manualCaptures,
    rowId,
  );
  if (!del.ok) return del;

  // Clear the thread entry
  delete threads[input.threadId];
  await writeCaptureThreads(root, threads);

  const receipt = rowInfo
    ? `Removed capture of ${rowInfo.amount}${rowInfo.payee ? ` (${rowInfo.payee})` : ""} from Manual captures`
    : "Removed the last captured entry from Manual captures";

  await appendLog(root, {
    domainSlug: FINANCE_DOMAIN_SLUG,
    type: "capture.undone",
    summary: receipt,
    payload: {
      databaseId: FINANCE_DB_IDS.manualCaptures,
      rowId,
      amount: rowInfo?.amount ?? null,
      payee: rowInfo?.payee ?? null,
    },
    actor: input.actor,
  });

  return {
    ok: true,
    value: {
      posted: false,
      ask: receipt,
      rowId: null,
    },
  };
}

export async function correctCapture(
  root: string,
  input: {
    text: string;
    today: string;
    threadId: string;
    actor: Actor;
  },
): Promise<Result<CaptureOutcome>> {
  const { text, today, threadId, actor } = input;

  // Check kit installed
  const finArea = await openLiveDomain(root, FINANCE_DOMAIN_SLUG);
  if (!finArea.ok) return finArea;
  try {
    const registry = await readRegistry(finArea.value.paths.registry);
    if (!registry.installedKits.includes(FINANCE_KIT_ID)) {
      return { ok: false, error: "Install the Finance kit first" };
    }

    const ensured = await ensureManualCapturesDatabase(root);
    if (!ensured.ok) return { ok: false, error: ensured.error };

    const settings = registry.finance ?? {
      homeCurrency: "ZAR",
      usdZarRate: null,
      usdZarAsOf: null,
      defaultCaptureAccountId: null,
    };
    const homeCurrency = (settings.homeCurrency as "ZAR" | "USD") ?? "ZAR";

    const accountsRes = await listRows(
      root,
      FINANCE_DOMAIN_SLUG,
      FINANCE_DB_IDS.accounts,
    );
    if (!accountsRes.ok) return { ok: false, error: accountsRes.error };
    const accounts = accountsRes.value.map((r) => ({
      id: r.id,
      name: (r.cells.name as string) ?? "",
      type: (r.cells.type as string) ?? "",
      currency: (r.cells.currency as string) ?? "ZAR",
    }));

    const categoriesRes = await listRows(
      root,
      FINANCE_DOMAIN_SLUG,
      FINANCE_DB_IDS.categories,
    );
    if (!categoriesRes.ok) return { ok: false, error: categoriesRes.error };
    let categories = categoriesRes.value.map((r) => ({
      id: r.id,
      name: (r.cells.name as string) ?? "",
    }));

    const parsed = parseUtterance(text, today, accounts, homeCurrency);
    if (parsed.amount === null) {
      return {
        ok: true,
        value: { posted: false, ask: "What amount?", rowId: null },
      };
    }

    const { accountId } = selectAccount(parsed, settings, accounts);

    await ensureUncategorized(root, categories);
    const refreshed = await listRows(
      root,
      FINANCE_DOMAIN_SLUG,
      FINANCE_DB_IDS.categories,
    );
    if (refreshed.ok) {
      categories = refreshed.value.map((r) => ({
        id: r.id,
        name: (r.cells.name as string) ?? "",
      }));
    }
    const categoryId = selectCategory(text, categories);
    const categoryName =
      categories.find((c) => c.id === categoryId)?.name ?? "Uncategorized";

    const amount = resolveAmount(parsed, parsed.isInflow);
    if (amount === null) {
      return {
        ok: true,
        value: { posted: false, ask: "What amount?", rowId: null },
      };
    }

    // Use the existing row id for this thread
    const threads = await readCaptureThreads(root);
    const rowId = threads[threadId];
    if (!rowId) {
      return { ok: false, error: "Nothing to undo" };
    }

    // Preserve provenance/reconciliation metadata and any linked receipt file.
    const existing = await getRow(
      root,
      FINANCE_DOMAIN_SLUG,
      FINANCE_DB_IDS.manualCaptures,
      rowId,
    );
    const prev = existing.ok && existing.value ? existing.value.cells : {};
    const existingSource: CaptureSource =
      prev.source === "phone" || prev.source === "chat" || prev.source === "manual"
        ? prev.source
        : "chat";
    const existingLoggedOn =
      typeof prev.logged_on === "string" && /^\d{4}-\d{2}-\d{2}$/.test(prev.logged_on)
        ? prev.logged_on
        : today;
    const existingReconStatus: ManualCaptureReconStatus =
      prev.recon_status === "unreconciled" ||
      prev.recon_status === "matched" ||
      prev.recon_status === "unmatched" ||
      prev.recon_status === "dismissed"
        ? prev.recon_status
        : "unreconciled";

    const accountName = accountId
      ? (accounts.find((a) => a.id === accountId)?.name ?? "")
      : "";
    const payee = cleanPayee(parsed.payee, accounts, categories, categoryName);

    const cells = {
      date: parsed.date,
      amount,
      payee,
      // A correction is a new sentence: keep that sentence, not the old wording.
      description: text,
      category: categoryId,
      source: existingSource,
      logged_on: existingLoggedOn,
      recon_status: existingReconStatus,
      matched_transaction: prev.matched_transaction ?? null,
      matched_amount: prev.matched_amount ?? null,
      recon_note: prev.recon_note ?? null,
      reconciled_on: prev.reconciled_on ?? null,
      source_file: prev.source_file ?? null,
    };

    const upserted = await upsertRow(
      root,
      FINANCE_DOMAIN_SLUG,
      FINANCE_DB_IDS.manualCaptures,
      { id: rowId, cells },
    );
    if (!upserted.ok) return { ok: false, error: upserted.error };

    const accountBit = accountName ? ` • ${accountName}` : "";
    const payeeBit = payee ? ` • ${payee}` : "";
    const receipt = `${amount < 0 ? "-" : ""}${Math.abs(amount)} ${parsed.currency} on ${parsed.date}${accountBit} • ${categoryName}${payeeBit} (Manual captures · ${existingReconStatus})`;

    return {
      ok: true,
      value: {
        posted: true,
        rowId,
        receipt,
        amount,
        currency: parsed.currency,
        date: parsed.date,
        accountName,
        categoryName,
        payee,
        source: existingSource,
        reconStatus: existingReconStatus,
        databaseId: FINANCE_DB_IDS.manualCaptures,
      },
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
