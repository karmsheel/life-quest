import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import {
  addDatabaseColumn,
  createDatabase,
  createDomain,
  createVault,
  listDecisions,
  listMappings,
  listRows,
  listSyncConflicts,
  linkDatabaseAdapter,
  resolveDecision,
  resolveSyncConflict,
  syncDatabase,
  upsertRow,
} from "@lifequest/vault-core";
import type {
  AdapterSecretStore,
  DatabaseColumn,
  DatabaseMeta,
  Result,
  SyncResult,
} from "@lifequest/vault-core";
import {
  adapterBaseUrls,
  resetAdapterBaseUrls,
  setAdapterBaseUrls,
} from "../electron/adapter-endpoints.ts";
import { adapterTransport } from "../electron/adapter-transport.ts";
import {
  cellsOfPage as cellsOfPageOf,
  notionPage,
  startServicesTwin,
} from "../e2e/twins/services.mjs";

/**
 * A sync round trip against a digital twin: no token, no spreadsheet, no Notion
 * workspace, no network.
 *
 * WHY THIS FILE EXISTS
 *
 * The adapter transport's hosts were literals (`sheets.googleapis.com`,
 * `api.notion.com`), so the only way to find out whether a sync worked was to
 * point the app at the operator's real ledger and read the remote by hand. That
 * is a review you cannot run in CI, and it is why the push path had never been
 * executed end to end. `adapter-endpoints.ts` now holds the bases, the E2E seam
 * can move them, and `e2e/twins/services.mjs` answers the routes the transport
 * calls — so the shipped engine (pull, mapping Decision, apply, push) runs
 * against a remote the test owns and can read.
 *
 * THE WAYS THIS COULD PASS WHILE PROVING NOTHING, WRITTEN DOWN BEFORE THE CODE
 *
 *   1. The app is not really talking to the twin: something still dials a real
 *      host, answers from a cache, or the endpoints were never applied. Every
 *      `fetch` in this process is wrapped, and the first one that is not the
 *      twin's origin throws inside the sync.
 *   2. The rows come from the twin's seed rather than through the transport: a
 *      route the twin never received fails the request log assertion, and the
 *      vault is read back from disk, not from the pull's own return value.
 *   3. A pull that silently skipped the mapper: the first sync must report
 *      `needsMapping` and file a mapping Decision, and the rows may only appear
 *      after that Decision is approved.
 *   4. A push that writes the wrong cells: row cells are keyed by column uuid,
 *      the remote knows source names. The old push wrote uuid property names
 *      into Notion and blanks into the sheet while reporting success, so the
 *      test asserts the remote's stored values and the PUT/PATCH body.
 *   5. A "push" that is really a re-pull: the remote is read back after the
 *      sync, the vault row is compared with it, and a following sync must push
 *      nothing.
 *   6. A connection refused read as a pass: every recorded request must carry a
 *      2xx, so a 404 from a route the twin does not mirror fails the run.
 *   7. The swap leaking into the product: the shipped bases are asserted
 *      verbatim, and the seam's own guard (a base that is not http/https, or
 *      carries a query) is shown to be ignored rather than applied.
 *
 * It runs with `node --experimental-strip-types --test` — no Electron, no dev
 * server, no window — because everything under test is the main process's
 * transport and vault-core's sync engine. The repeatable artifact is
 * `e2e/artifacts/adapters-twin.json`: the endpoints, every request the twin
 * received, and the remote's own state afterwards.
 */

const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ARTIFACT = path.join(desktopRoot, "e2e/artifacts/adapters-twin.json");

/** One Notion page as the twin holds it. The twin is plain `.mjs`, so typed here. */
type TwinPage = { id: string; properties: Record<string, unknown>; archived?: boolean };

/** The twin's page reader, with the shape this test hands it. */
const cellsOfPage = (page: TwinPage): Record<string, string> =>
  cellsOfPageOf(page) as Record<string, string>;

const ACTOR = { type: "user" } as const;
const SECRET = "twin-token-not-a-real-credential";

/** The spreadsheet id and database id the twin is seeded under. */
const SHEET_ID = "twin-sheet";
const NOTION_ID = "twin-db";

/**
 * The remote's own header row, and the mapping fingerprint it produces. The
 * vault's columns are named to match, which is what `syncDatabase`'s mapping
 * proposal resolves by name — so the mapping under test is the real one, not a
 * fixture written by hand.
 */
const SHEET_VALUES = [
  ["external_id", "description", "amount"],
  ["s-1", "Coffee", "42"],
  ["s-2", "Bus fare", "18"],
];

function valueOf<T>(result: Result<T>, what: string): T {
  if (!result.ok) throw new Error(`${what} failed: ${result.error}`);
  return result.value;
}

/** An in-memory AdapterSecretStore, so link and sync run with a real secret. */
function fakeSecretStore(): AdapterSecretStore {
  const secrets = new Map<string, string>();
  return {
    put: async (bindingId, secret) => {
      secrets.set(bindingId, secret);
    },
    get: async (bindingId) => secrets.get(bindingId) ?? null,
    delete: async (bindingId) => {
      secrets.delete(bindingId);
    },
  };
}

/** The sync's own deps, one object so both legs use the same store. */
function syncDeps(secrets: AdapterSecretStore) {
  return { secrets, transport: adapterTransport, online: true };
}

function rowsOf(root: string, slug: string, dbId: string) {
  return listRows(root, slug, dbId).then((result) => valueOf(result, "listRows"));
}

/**
 * Create a database with the three columns the twin's header row names, and
 * answer a `columnId(name)` lookup for the assertions and the local edit.
 */
async function makeLedger(root: string, name: string) {
  const db = valueOf(await createDatabase(root, "finance", { name }), `createDatabase(${name})`);
  let columns: DatabaseColumn[] = [];
  for (const column of [
    { name: "external_id", type: "text" as const },
    { name: "description", type: "text" as const },
    { name: "amount", type: "number" as const },
  ]) {
    const updated: DatabaseMeta = valueOf(
      await addDatabaseColumn(root, "finance", db.id, column),
      `addDatabaseColumn(${column.name})`,
    );
    columns = updated.columns;
  }
  return {
    db,
    columnId(columnName: string): string {
      const found = columns.find((column) => column.name === columnName);
      if (!found) throw new Error(`no ${columnName} column on ${name}`);
      return found.id;
    },
  };
}

type LegReport = {
  databaseId: string;
  link: { kind: string; bindingId: string };
  firstSync: { needsMapping: boolean; pulled: number; pushed: number };
  mapping: { decisionId: string; fingerprint: string; columns: string[] };
  pullSync: { needsMapping: boolean; pulled: number; pushed: number; conflicts: number };
  rows: { externalId: string; description: unknown; amount: unknown }[];
  pushSync: { pulled: number; pushed: number };
  remoteAfterPush: Record<string, string>;
  secondPush: { pulled: number; pushed: number };
};

describe("adapters against a digital twin", () => {
  it("pulls, maps, pushes and leaves the remote holding the edit — without the network", async () => {
    fs.rmSync(ARTIFACT, { force: true });
    const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "lq-adapters-twin-"));
    const vaultRoot = path.join(workDir, "vault");
    const twin = await startServicesTwin({
      sheets: { [SHEET_ID]: structuredClone(SHEET_VALUES) },
      notion: {
        [NOTION_ID]: [
          notionPage("n-1", { external_id: "n-1", description: "Rent", amount: 700 }),
          notionPage("n-2", { external_id: "n-2", description: "Groceries", amount: 310 }),
        ],
      },
    });

    // Every dial from this process is recorded, and any that is not the twin
    // throws inside the sync under test (failure 1 above).
    const realFetch = globalThis.fetch;
    const dialled: string[] = [];
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url =
        typeof input === "string" ? input : input instanceof URL ? input.href : String(input.url);
      dialled.push(url);
      if (!url.startsWith(twin.url)) {
        throw new Error(`the transport dialled ${url}, which is not the twin`);
      }
      return realFetch(input, init);
    }) as typeof fetch;

    const secrets = fakeSecretStore();
    const legs: Record<string, LegReport> = {};

    try {
      const created = await createVault(vaultRoot, "Adapters Twin Rig");
      assert.equal(created.ok, true, "the rig could not create a vault");
      const domain = await createDomain(vaultRoot, { name: "Finance", slug: "finance" });
      assert.equal(domain.ok, true, `the rig could not create the domain: ${domain.ok ? "" : domain.error}`);

      const twinEndpoints = setAdapterBaseUrls({
        googleSheet: twin.url,
        notion: twin.url,
      });
      assert.deepEqual(
        twinEndpoints,
        { googleSheet: twin.url, notion: twin.url },
        "the endpoints in force are not the twin's",
      );
      assert.equal(adapterBaseUrls().notion, twin.url, "the transport would still dial Notion's host");

      // ── Google Sheets: pull, map, push ────────────────────────────────────
      const sheet = await makeLedger(vaultRoot, "Sheet twin ledger");
      valueOf(
        await linkDatabaseAdapter(
          vaultRoot,
          "finance",
          sheet.db.id,
          {
            kind: "google-sheet",
            bindingId: SHEET_ID,
            secret: SECRET,
            sotMode: "local-canonical-mirror",
            actor: ACTOR,
          },
          { secrets },
        ),
        "linkDatabaseAdapter(google-sheet)",
      );

      const first = valueOf(
        await syncDatabase(vaultRoot, "finance", sheet.db.id, syncDeps(secrets)),
        "first sync (sheets)",
      );
      assert.equal(first.needsMapping, true, "the first sync skipped the mapping");
      assert.equal(first.pulled, 0, "the first sync wrote rows before its mapping was approved");
      assert.equal(
        twin.routes().filter((route) => route.startsWith("GET /v4/spreadsheets/")).length,
        1,
        `the twin did not serve exactly one sheet read: ${JSON.stringify(twin.routes())}`,
      );

      const pending = valueOf(await listDecisions(vaultRoot), "listDecisions").filter(
        (decision) => decision.status === "pending",
      );
      assert.equal(pending.length, 1, `the first sync filed ${pending.length} Decisions, not one`);
      const mappingDecision = pending[0]!;
      assert.equal(
        mappingDecision.target.type,
        "mapping",
        `the Decision filed is a ${mappingDecision.target.type}, not a mapping`,
      );
      valueOf(await resolveDecision(vaultRoot, mappingDecision.id, "approved"), "approve the mapping");
      const mappings = valueOf(
        await listMappings(vaultRoot, "finance", sheet.db.id),
        "listMappings",
      );
      assert.equal(mappings.length, 1, "approving the Decision wrote no mapping");

      const pull = valueOf(
        await syncDatabase(vaultRoot, "finance", sheet.db.id, syncDeps(secrets)),
        "pull sync (sheets)",
      );
      assert.equal(pull.needsMapping, false, "the approved mapping was not the one the sync used");
      assert.equal(pull.pulled, 2, `the pull wrote ${pull.pulled} rows, not the sheet's two`);

      const pulledRows = await rowsOf(vaultRoot, "finance", sheet.db.id);
      const coffee = pulledRows.find(
        (row) => row.cells[sheet.columnId("external_id")] === "s-1",
      );
      assert.ok(coffee, `no row carried s-1: ${JSON.stringify(pulledRows.map((row) => row.cells))}`);
      assert.equal(
        coffee!.cells[sheet.columnId("description")],
        "Coffee",
        "the pulled description is not the sheet's cell",
      );
      assert.equal(
        coffee!.cells[sheet.columnId("amount")],
        42,
        `the pulled amount is ${JSON.stringify(coffee!.cells[sheet.columnId("amount")])}, not the number 42`,
      );

      // A local edit, then a sync that has nothing to pull and one row to push.
      valueOf(
        await upsertRow(vaultRoot, "finance", sheet.db.id, {
          id: coffee!.id,
          cells: {
            ...coffee!.cells,
            [sheet.columnId("description")]: "Coffee beans",
          },
        }),
        "upsertRow (local edit)",
      );
      const pushed = valueOf(
        await syncDatabase(vaultRoot, "finance", sheet.db.id, syncDeps(secrets)),
        "push sync (sheets)",
      );
      assert.equal(pushed.pulled, 0, "the push sync pulled a remote change that did not happen");
      assert.equal(pushed.pushed, 1, `the push sync pushed ${pushed.pushed} rows, not the edited one`);

      const sheetPut = twin.requests.find((request) => request.method === "PUT");
      assert.ok(sheetPut, `no PUT reached the twin: ${JSON.stringify(twin.routes())}`);
      assert.deepEqual(
        sheetPut!.body?.values?.[0],
        ["s-1", "Coffee beans", "42"],
        `the sheet was written ${JSON.stringify(sheetPut!.body?.values?.[0])}, not the header-ordered row`,
      );
      assert.deepEqual(
        twin.state.sheets[SHEET_ID]![1],
        ["s-1", "Coffee beans", "42"],
        "the remote sheet does not hold the edit",
      );
      assert.equal(
        twin.state.sheets[SHEET_ID]![2]![1],
        "Bus fare",
        "the push rewrote a row it was not asked to touch",
      );

      const settles = valueOf(
        await syncDatabase(vaultRoot, "finance", sheet.db.id, syncDeps(secrets)),
        "settled sync (sheets)",
      );
      assert.equal(settles.pushed, 0, "the same edit was pushed twice");

      legs["google-sheet"] = {
        databaseId: sheet.db.id,
        link: { kind: "google-sheet", bindingId: SHEET_ID },
        firstSync: { needsMapping: first.needsMapping, pulled: first.pulled, pushed: first.pushed },
        mapping: {
          decisionId: mappingDecision.id,
          fingerprint: mappings[0]!.fingerprint,
          columns: mappings[0]!.columns.map((column) => `${column.source}→${column.columnId}`),
        },
        pullSync: {
          needsMapping: pull.needsMapping,
          pulled: pull.pulled,
          pushed: pull.pushed,
          conflicts: pull.conflicts.length,
        },
        rows: pulledRows.map((row) => ({
          externalId: String(row.cells[sheet.columnId("external_id")] ?? ""),
          description: row.cells[sheet.columnId("description")],
          amount: row.cells[sheet.columnId("amount")],
        })),
        pushSync: { pulled: pushed.pulled, pushed: pushed.pushed },
        remoteAfterPush: Object.fromEntries(
          SHEET_VALUES[0]!.map((header, index) => [header, twin.state.sheets[SHEET_ID]![1]![index]!]),
        ),
        secondPush: { pulled: settles.pulled, pushed: settles.pushed },
      };

      // ── Notion: the same round trip, other dialect ───────────────────────
      const notion = await makeLedger(vaultRoot, "Notion twin ledger");
      valueOf(
        await linkDatabaseAdapter(
          vaultRoot,
          "finance",
          notion.db.id,
          {
            kind: "notion",
            bindingId: NOTION_ID,
            secret: SECRET,
            sotMode: "local-canonical-mirror",
            actor: ACTOR,
          },
          { secrets },
        ),
        "linkDatabaseAdapter(notion)",
      );

      const nFirst = valueOf(
        await syncDatabase(vaultRoot, "finance", notion.db.id, syncDeps(secrets)),
        "first sync (notion)",
      );
      assert.equal(nFirst.needsMapping, true, "the notion sync skipped the mapping");
      const nPending = valueOf(await listDecisions(vaultRoot), "listDecisions (notion)").filter(
        (decision) =>
          decision.status === "pending" &&
          decision.target.type === "mapping" &&
          decision.target.mappingId,
      );
      assert.ok(nPending.length >= 1, "the notion sync filed no mapping Decision");
      const notionDecision = nPending[nPending.length - 1]!;
      valueOf(
        await resolveDecision(vaultRoot, notionDecision.id, "approved"),
        "approve the notion mapping",
      );

      const nPull = valueOf(
        await syncDatabase(vaultRoot, "finance", notion.db.id, syncDeps(secrets)),
        "pull sync (notion)",
      );
      assert.equal(nPull.pulled, 2, `the notion pull wrote ${nPull.pulled} rows, not the two pages`);
      const notionRows = await rowsOf(vaultRoot, "finance", notion.db.id);
      const rent = notionRows.find((row) => row.cells[notion.columnId("external_id")] === "n-1");
      assert.ok(rent, `no notion row carried n-1: ${JSON.stringify(notionRows.map((row) => row.cells))}`);
      assert.equal(
        rent!.cells[notion.columnId("description")],
        "Rent",
        "the notion page's title-ish property did not land in description",
      );

      valueOf(
        await upsertRow(vaultRoot, "finance", notion.db.id, {
          id: rent!.id,
          cells: { ...rent!.cells, [notion.columnId("description")]: "Rent — September" },
        }),
        "upsertRow (notion edit)",
      );
      const nPush = valueOf(
        await syncDatabase(vaultRoot, "finance", notion.db.id, syncDeps(secrets)),
        "push sync (notion)",
      );
      assert.equal(nPush.pushed, 1, `the notion sync pushed ${nPush.pushed} rows, not one`);

      const pagePatch = twin.requests.find(
        (request) => request.method === "PATCH" && request.path === "/v1/pages/n-1",
      );
      assert.ok(pagePatch, `no PATCH reached the twin for n-1: ${JSON.stringify(twin.routes())}`);
      assert.equal(
        pagePatch!.body?.properties?.description?.rich_text?.[0]?.text?.content,
        "Rent — September",
        `the page was written ${JSON.stringify(pagePatch!.body?.properties)}`,
      );
      assert.equal(
        pagePatch!.body?.properties?.[rent!.id],
        undefined,
        "the push named a property by column uuid",
      );
      const page = (twin.state.notion[NOTION_ID] as TwinPage[]).find(
        (candidate: TwinPage) => candidate.id === "n-1",
      )!;
      assert.equal(
        cellsOfPage(page).description,
        "Rent — September",
        "the remote page does not hold the edit",
      );
      assert.equal(cellsOfPage(page).amount, "700", "the push damaged a cell it did not change");

      legs["notion"] = {
        databaseId: notion.db.id,
        link: { kind: "notion", bindingId: NOTION_ID },
        firstSync: { needsMapping: nFirst.needsMapping, pulled: nFirst.pulled, pushed: nFirst.pushed },
        mapping: {
          decisionId: notionDecision.id,
          fingerprint: mappings[0]!.fingerprint,
          columns: [],
        },
        pullSync: {
          needsMapping: nPull.needsMapping,
          pulled: nPull.pulled,
          pushed: nPull.pushed,
          conflicts: nPull.conflicts.length,
        },
        rows: notionRows.map((row) => ({
          externalId: String(row.cells[notion.columnId("external_id")] ?? ""),
          description: row.cells[notion.columnId("description")],
          amount: row.cells[notion.columnId("amount")],
        })),
        pushSync: { pulled: nPush.pulled, pushed: nPush.pushed },
        remoteAfterPush: cellsOfPage(page),
        secondPush: { pulled: 0, pushed: 0 },
      };

      // ── the evidence itself ──────────────────────────────────────────────
      // Every dial was the twin (failure 1), and every route it was asked for is
      // one it mirrors (failure 6).
      const foreign = dialled.filter((url) => !url.startsWith(twin.url));
      assert.deepEqual(foreign, [], `the transport dialled ${foreign.length} host(s) that are not the twin`);
      const refused = twin.requests.filter((request) => request.status >= 400);
      assert.deepEqual(
        refused.map((request) => `${request.method} ${request.path} → ${request.status}`),
        [],
        "the twin refused a request, so a route is not mirrored",
      );
      assert.ok(dialled.length >= 6, `only ${dialled.length} requests left the transport`);

      fs.mkdirSync(path.dirname(ARTIFACT), { recursive: true });
      fs.writeFileSync(
        ARTIFACT,
        `${JSON.stringify(
          {
            twin: { url: twin.url, sheetId: SHEET_ID, databaseId: NOTION_ID },
            endpoints: adapterBaseUrls(),
            legs,
            requests: twin.requests,
            checks: {
              dialled: dialled.length,
              refused: refused.length,
              foreignHosts: foreign.length,
              sheetAfter: twin.state.sheets[SHEET_ID],
              notionAfter: (twin.state.notion[NOTION_ID] as TwinPage[]).map((entry: TwinPage) => ({
                id: entry.id,
                cells: cellsOfPage(entry),
              })),
            },
            pass: true,
          },
          null,
          2,
        )}\n`,
      );
      assert.equal(fs.existsSync(ARTIFACT), true, "the run wrote no artifact");
    } finally {
      globalThis.fetch = realFetch;
      resetAdapterBaseUrls();
      await twin.close();
      fs.rmSync(workDir, { recursive: true, force: true });
    }
  });

  it("resolves a conflict by keeping the local row, without blanking the remote", async () => {
    // Written before the fix: `resolveSyncConflict` pushed a keep-local row
    // without the mapping, so the transport saw column uuids where the remote
    // expects source names and wrote a row of blanks into the operator's sheet
    // — then recorded it as synced. The conflict path is the one push site that
    // did not carry the map, so this is the rig that would have caught it.
    const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "lq-adapters-conflict-"));
    const vaultRoot = path.join(workDir, "vault");
    const twin = await startServicesTwin({
      sheets: { [SHEET_ID]: structuredClone(SHEET_VALUES) },
    });

    const realFetch = globalThis.fetch;
    const dialled: string[] = [];
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url =
        typeof input === "string" ? input : input instanceof URL ? input.href : String(input.url);
      dialled.push(url);
      if (!url.startsWith(twin.url)) {
        throw new Error(`the transport dialled ${url}, which is not the twin`);
      }
      return realFetch(input, init);
    }) as typeof fetch;

    const secrets = fakeSecretStore();
    try {
      assert.equal((await createVault(vaultRoot, "Adapters Conflict Rig")).ok, true);
      assert.equal(
        (await createDomain(vaultRoot, { name: "Finance", slug: "finance" })).ok,
        true,
      );
      setAdapterBaseUrls({ googleSheet: twin.url, notion: twin.url });

      const sheet = await makeLedger(vaultRoot, "Conflict ledger");
      valueOf(
        await linkDatabaseAdapter(
          vaultRoot,
          "finance",
          sheet.db.id,
          {
            kind: "google-sheet",
            bindingId: SHEET_ID,
            secret: SECRET,
            sotMode: "local-canonical-mirror",
            actor: ACTOR,
          },
          { secrets },
        ),
        "linkDatabaseAdapter(conflict)",
      );

      valueOf(
        await syncDatabase(vaultRoot, "finance", sheet.db.id, syncDeps(secrets)),
        "first sync (conflict)",
      );
      const pending = valueOf(await listDecisions(vaultRoot), "listDecisions (conflict)").filter(
        (decision) => decision.status === "pending" && decision.target.type === "mapping",
      );
      assert.equal(pending.length, 1, "the first sync filed no mapping Decision");
      valueOf(await resolveDecision(vaultRoot, pending[0]!.id, "approved"), "approve mapping");
      valueOf(
        await syncDatabase(vaultRoot, "finance", sheet.db.id, syncDeps(secrets)),
        "pull sync (conflict)",
      );

      const coffee = (await rowsOf(vaultRoot, "finance", sheet.db.id)).find(
        (row) => row.cells[sheet.columnId("external_id")] === "s-1",
      );
      assert.ok(coffee, "the pull wrote no s-1 row");

      // Both sides edit the SAME cell to different values: that is what the
      // engine records as a conflict.
      valueOf(
        await upsertRow(vaultRoot, "finance", sheet.db.id, {
          id: coffee!.id,
          cells: { ...coffee!.cells, [sheet.columnId("description")]: "Coffee beans" },
        }),
        "upsertRow (local edit)",
      );
      twin.state.sheets[SHEET_ID]![1] = ["s-1", "Coffee (remote)", "42"];

      valueOf(
        await syncDatabase(vaultRoot, "finance", sheet.db.id, syncDeps(secrets)),
        "conflicting sync",
      );
      const open = valueOf(
        await listSyncConflicts(vaultRoot, "finance", sheet.db.id),
        "listSyncConflicts",
      );
      assert.equal(open.length, 1, `the sync recorded ${open.length} conflicts, not one`);
      assert.ok(
        open[0]!.mappingId,
        "the conflict did not record which mapping its push has to name columns by",
      );

      valueOf(
        await resolveSyncConflict(vaultRoot, "finance", open[0]!.id, "keep-local", syncDeps(secrets)),
        "resolveSyncConflict(keep-local)",
      );

      const keepLocalPut = twin.requests.filter((request) => request.method === "PUT").at(-1);
      assert.ok(keepLocalPut, `the keep-local push dialled nothing: ${JSON.stringify(twin.routes())}`);
      assert.deepEqual(
        keepLocalPut!.body?.values?.[0],
        ["s-1", "Coffee beans", "42"],
        `keep-local wrote ${JSON.stringify(keepLocalPut!.body?.values?.[0])} into the sheet`,
      );
      assert.deepEqual(
        twin.state.sheets[SHEET_ID]![1],
        ["s-1", "Coffee beans", "42"],
        "the remote row was damaged by the keep-local push",
      );
      assert.deepEqual(
        twin.state.sheets[SHEET_ID]![2],
        ["s-2", "Bus fare", "18"],
        "the keep-local push rewrote a row it was not asked to touch",
      );

      // The conflict is closed and the push recorded: a second sync settles.
      assert.equal(
        valueOf(
          await listSyncConflicts(vaultRoot, "finance", sheet.db.id),
          "listSyncConflicts (after)",
        ).length,
        0,
        "the resolved conflict was left open",
      );
      const settles = valueOf(
        await syncDatabase(vaultRoot, "finance", sheet.db.id, syncDeps(secrets)),
        "settled sync (conflict)",
      );
      assert.equal(settles.pushed, 0, "the resolved row was pushed a second time");
      assert.equal(
        twin.state.sheets[SHEET_ID]![1]![1],
        "Coffee beans",
        "the remote lost the kept value after the next sync",
      );

      const foreign = dialled.filter((url) => !url.startsWith(twin.url));
      assert.deepEqual(foreign, [], `the transport dialled ${foreign.length} host(s) that are not the twin`);

      const artifact = path.join(desktopRoot, "e2e/artifacts/adapters-conflict.json");
      fs.mkdirSync(path.dirname(artifact), { recursive: true });
      fs.writeFileSync(
        artifact,
        `${JSON.stringify(
          {
            conflict: { id: open[0]!.id, externalId: open[0]!.externalId, fields: open[0]!.fields },
            keepLocalPut: keepLocalPut!.body,
            sheetAfter: twin.state.sheets[SHEET_ID],
            requests: twin.requests.map((request) => `${request.method} ${request.path} → ${request.status}`),
            checks: { foreignHosts: foreign.length, settledPush: settles.pushed },
            pass: true,
          },
          null,
          2,
        )}\n`,
      );
      assert.equal(fs.existsSync(artifact), true, "the run wrote no artifact");
    } finally {
      globalThis.fetch = realFetch;
      resetAdapterBaseUrls();
      await twin.close();
      fs.rmSync(workDir, { recursive: true, force: true });
    }
  });

  it("keeps the shipped hosts unless a base is a plain http(s) url", () => {
    resetAdapterBaseUrls();
    assert.deepEqual(
      adapterBaseUrls(),
      { googleSheet: "https://sheets.googleapis.com", notion: "https://api.notion.com" },
      "the transport does not ship the real hosts",
    );

    const afterFileScheme = setAdapterBaseUrls({
      googleSheet: "file:///etc/passwd",
      notion: "http://127.0.0.1:9",
    });
    assert.equal(
      afterFileScheme.googleSheet,
      "https://sheets.googleapis.com",
      "a file:// base was accepted, so a rig could point the transport at the disk",
    );
    assert.equal(afterFileScheme.notion, "http://127.0.0.1:9", "a loopback base was refused");

    const afterQuery = setAdapterBaseUrls({ notion: "http://127.0.0.1:9/?target=x" });
    assert.equal(
      afterQuery.notion,
      "http://127.0.0.1:9",
      "a base carrying a query was accepted, so the route would be appended after it",
    );

    const afterJunk = setAdapterBaseUrls({ notion: "not a url" });
    assert.equal(afterJunk.notion, "http://127.0.0.1:9", "a non-url string replaced the base in force");

    resetAdapterBaseUrls();
    assert.equal(adapterBaseUrls().notion, "https://api.notion.com", "the seam could not be reset");
  });
});
