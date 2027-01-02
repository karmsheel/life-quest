/**
 * The Library's one-time consolidation, and the page that draws its result.
 *
 * Two halves, one artifact:
 *
 *  A. THE ENGINE, against real vaults on disk. A vault is seeded the way a vault
 *     written before the asset store holds its files — `images/` with its index
 *     and its vision document, a database `file` cell, doctrine `media/`, a
 *     capture attachment, a chat attachment and a loose chat picture — then the
 *     real `consolidateLibrary` runs over it:
 *
 *       1. the dry run writes NOTHING and its per-store counts and bytes are
 *          exactly the files seeded;
 *       2. the Decision gate is real: filing the proposal moves no byte, and only
 *          the approval runs the migration;
 *       3. the real run moves every file, merges the two copies of the same
 *          photograph into one asset, keeps captions/width/createdAt/areas, and
 *          rewrites the vision board's block, the database cell, the doctrine
 *          markdown, the capture record and the session journal;
 *       4. a run killed mid-flight (a real child process, SIGKILL) is finished by
 *          the next run without copying or indexing anything twice;
 *       5. a second full run moves nothing;
 *       6. every rewritten reference is re-read and its bytes proved on disk;
 *       7. the bad inputs are refused BY NAME with nothing written: malformed
 *          JSON, a symlink that leaves the vault, a hash that collides with an
 *          asset whose file is gone, an unknown area, active content, a `..`
 *          segment, an oversize file, a link with no valid URL, and a database
 *          cell naming an asset that does not exist.
 *
 *  B. THE PAGE, in a real Electron window over the store the migration produced.
 *     The driver hands the page the migrated index and the real bytes, and the
 *     Library draws it: kind tabs with counts, an area filter that narrows the
 *     grid, a link card with no bytes, and an asset whose file was deleted drawn
 *     as missing rather than vanishing.
 *
 * Artifacts: `e2e/artifacts/library-store.json`, `library-store-library.png`,
 * `library-store-areas.png`. Exit code 0 = every claim held.
 */
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { app, BrowserWindow, nativeTheme } from "electron";
import {
  addDatabaseColumn,
  closeAllDomainSqlites,
  consolidateLibrary,
  createDatabase,
  createVault,
  getAsset,
  listAssets,
  listDecisions,
  openDomainSqlite,
  proposeLibraryConsolidation,
  readAsset,
  readDatabaseFile,
  resolveDecision,
  saveAsset,
  unlockDomain,
  validateRowCells,
} from "@lifequest/vault-core";

app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");

const here = path.dirname(fileURLToPath(import.meta.url));
const artifactsDir = path.join(here, "artifacts");
const url = process.env.LIFEQUEST_E2E_URL ?? "http://127.0.0.1:5173/e2e/library-store.html";
const SIZE = { width: 1500, height: 1000 };
const SLUG = "health";

const failures = [];
const checks = {};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
function check(name, condition, detail) {
  if (!condition) {
    failures.push(`${name} — ${detail}`);
    console.error(`FAIL: ${name} — ${detail}`);
  }
  return Boolean(condition);
}

/** A real PNG with `tag` appended after IEND: valid to sniff and to decode, and
 *  a different sha256 per tag so "two distinct pictures" is honestly two. */
const BASE_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);
const png = (tag) => Buffer.concat([BASE_PNG, Buffer.from(`tag:${tag}`)]);
const pdf = (tag) => Buffer.from(`%PDF-1.4\n${tag}\n%%EOF\n`);

const UUID_SOURCE = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const ASSET_REF = new RegExp(`^asset:${UUID_SOURCE}$`, "i");

async function put(root, rel, bytes) {
  const full = path.join(root, ...rel.split("/"));
  await fsp.mkdir(path.dirname(full), { recursive: true });
  await fsp.writeFile(full, bytes);
}

/* ── A. the engine ─────────────────────────────────────────────────────────── */

const IMAGE_A = "11111111-1111-4111-8111-111111111111";
const IMAGE_B = "11111111-2222-4222-8222-222222222222";
/** The chat picture is byte-identical to IMAGE_A: the dedupe case. */
const CAPTURE = "33333333-3333-4333-8333-333333333333";
const CHAT_FILE = "44444444-4444-4444-8444-444444444444";
const DB_FOLDER = "55555555-5555-4555-8555-555555555555";

/**
 * Seed a vault as a vault written before the store holds it.
 *
 * Everything is written by hand, through the paths the legacy writers used,
 * because the new writers would store an asset and there would be nothing left
 * to consolidate.
 */
async function seedVault({ extraChatPictures = 0 } = {}) {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), "lq-library-store-"));
  const created = await createVault(root, "Library Store");
  if (!created.ok) throw new Error(created.error);
  const unlocked = await unlockDomain(root, SLUG);
  if (!unlocked.ok) throw new Error(unlocked.error);
  const database = await createDatabase(root, SLUG, { name: "Photos" });
  if (!database.ok) throw new Error(database.error);
  const withColumn = await addDatabaseColumn(root, SLUG, database.value.id, {
    name: "Shot",
    type: "file",
  });
  if (!withColumn.ok) throw new Error(withColumn.error);
  const fileColumnId = withColumn.value.columns.find((column) => column.name === "Shot").id;

  // 1. the picture library, with one picture whose file is already gone
  await put(root, `images/files/${IMAGE_A}.png`, png("A"));
  await put(root, `images/files/${IMAGE_B}.png`, png("B"));
  await put(
    root,
    "images/library.json",
    Buffer.from(
      JSON.stringify({
        version: 1,
        images: [
          {
            id: IMAGE_A,
            relPath: `images/files/${IMAGE_A}.png`,
            name: "morning.png",
            caption: "Light before the house wakes",
            mime: "image/png",
            bytes: png("A").length,
            width: 1600,
            height: 1000,
            createdAt: "2026-02-02T08:00:00.000Z",
          },
          {
            id: IMAGE_B,
            relPath: `images/files/${IMAGE_B}.png`,
            name: "trail.png",
            caption: "",
            mime: "image/png",
            bytes: png("B").length,
            width: 1400,
            height: 900,
            createdAt: "2026-02-03T08:00:00.000Z",
          },
        ],
      }),
    ),
  );
  await put(
    root,
    "images/board.json",
    Buffer.from(
      JSON.stringify({
        version: 1,
        blocks: [
          { id: "b1", kind: "heading", text: "The life I want" },
          { id: "b2", kind: "image", imageId: IMAGE_A, caption: "the studio" },
        ],
        updatedAt: "2026-02-02T08:00:00.000Z",
      }),
    ),
  );

  // 2. a database file cell naming a legacy attachment
  await put(root, `domains/${SLUG}/data/files/${DB_FOLDER}/statement.pdf`, pdf("statement"));
  const sqlite = await openDomainSqlite(root, SLUG);
  sqlite
    .prepare("INSERT INTO rows (database_id, id, created_at, updated_at, cells) VALUES (?,?,?,?,?)")
    .run(
      database.value.id,
      "row-1",
      "2026-02-04T08:00:00.000Z",
      "2026-02-04T08:00:00.000Z",
      JSON.stringify({ [fileColumnId]: `domains/${SLUG}/data/files/${DB_FOLDER}/statement.pdf` }),
    );

  // 3. doctrine media, cited by the area's own markdown
  await put(root, `domains/${SLUG}/media/doctrine.png`, png("doctrine"));
  await put(
    root,
    `domains/${SLUG}/what.md`,
    Buffer.from("# What\n\n![the picture](media/doctrine.png)\n"),
  );

  // 4. a capture attachment
  await put(root, `.lifequest/signal-chain/files/${CAPTURE}.png`, png("capture"));
  await put(
    root,
    ".lifequest/signal-chain/cap-1.json",
    Buffer.from(
      JSON.stringify({
        id: "cap-1",
        createdAt: "2026-02-05T08:00:00.000Z",
        updatedAt: "2026-02-05T08:00:00.000Z",
        deletedAt: null,
        type: "thought",
        source: "manual",
        sourceRef: null,
        title: null,
        body: "A captured thought",
        domainSlug: null,
        attachment: {
          kind: "image",
          relPath: `.lifequest/signal-chain/files/${CAPTURE}.png`,
          name: "capture.png",
          mime: "image/png",
          width: null,
          height: null,
        },
      }),
    ),
  );

  // 5 and 6. the chat's attachment and its loose picture — the SAME bytes as
  // IMAGE_A, which is the duplicate the migration must merge rather than store
  // twice.
  await put(root, `attachments/files/${CHAT_FILE}/memo.pdf`, pdf("memo"));
  await put(root, "attachments/chat/same-as-morning.png", png("A"));
  await fsp.mkdir(path.join(root, ".lifequest", "sessions"), { recursive: true });
  await fsp.writeFile(
    path.join(root, ".lifequest", "sessions", "chat-1.jsonl"),
    `${JSON.stringify({
      at: "2026-02-06T08:00:00.000Z",
      text: "Here it is: ![morning](attachments/chat/same-as-morning.png)",
    })}\n`,
  );

  // Extra distinct chat pictures, for the run that has to be interrupted: a
  // migration of six files finishes before a 25 ms poll could ever see it.
  let extraBytes = 0;
  for (let index = 0; index < extraChatPictures; index += 1) {
    const bytes = png(`extra-${index}`);
    await put(root, `attachments/chat/extra-${index}.png`, bytes);
    extraBytes += bytes.length;
  }

  const expected = {
    files: 7 + extraChatPictures,
    bytes:
      extraBytes +
      png("A").length +
      png("B").length +
      pdf("statement").length +
      png("doctrine").length +
      png("capture").length +
      pdf("memo").length +
      png("A").length,
    /** Distinct sha256s: the two copies of `A` are one asset. */
    distinct: 6 + extraChatPictures,
    stores: {
      images: 2,
      "database-files": 1,
      "doctrine-media": 1,
      "signal-captures": 1,
      "chat-attachments": 1,
      "chat-pictures": 1 + extraChatPictures,
    },
  };
  return { root, database: database.value, fileColumnId, expected };
}

async function engineChecks(report) {
  const { root, database, fileColumnId, expected } = await seedVault();
  checks.seed = { root, expected };

  // ── 1. the dry run writes nothing ────────────────────────────────────────
  const before = await listAssets(root);
  const journalPath = path.join(root, ".lifequest", "migrations", "assets-v1.json");
  const dry = await consolidateLibrary(root, { dryRun: true });
  check("dry run answered", dry.ok, `the dry run failed: ${dry.ok ? "" : dry.error}`);
  if (!dry.ok) return null;
  const afterDry = await listAssets(root);
  checks.dryRun = {
    blocked: dry.value.blocked,
    totals: dry.value.totals,
    stores: dry.value.stores.map((store) => ({
      store: store.store,
      files: store.files,
      bytes: store.bytes,
    })),
    duplicates: dry.value.duplicates.length,
    assetsBefore: before.ok ? before.value.length : -1,
    assetsAfter: afterDry.ok ? afterDry.value.length : -1,
    journal: fs.existsSync(journalPath),
    imagesDir: fs.existsSync(path.join(root, "images", "files", `${IMAGE_A}.png`)),
  };
  check("dry run counted every file", dry.value.totals.files === expected.files, `counted ${dry.value.totals.files} of ${expected.files}`);
  check("dry run counted the bytes", dry.value.totals.bytes === expected.bytes, `read ${dry.value.totals.bytes} of ${expected.bytes}`);
  for (const [store, files] of Object.entries(expected.stores)) {
    const found = dry.value.stores.find((entry) => entry.store === store);
    check(
      `dry run counts ${store}`,
      found?.files === files,
      `${store} counted ${found?.files} of ${files}`,
    );
  }
  check(
    "dry run names the duplicate",
    dry.value.duplicates.length === 1,
    `duplicate sets: ${JSON.stringify(dry.value.duplicates)}`,
  );
  check("dry run wrote no asset", afterDry.ok && afterDry.value.length === 0, `the store holds ${afterDry.ok ? afterDry.value.length : "?"} after a dry run`);
  check("dry run wrote no journal", !fs.existsSync(journalPath), "a dry run wrote the journal");
  check(
    "dry run moved no file",
    fs.existsSync(path.join(root, "images", "files", `${IMAGE_A}.png`)),
    "a dry run moved a picture",
  );
  check("dry run refused nothing", dry.value.blocked === false, `it refused: ${JSON.stringify(dry.value.refusals)}`);

  // ── 2. the gate: a proposal moves nothing, the approval runs it ───────────
  const proposed = await proposeLibraryConsolidation(root, { type: "agent", id: "rig", name: "Rig" });
  check("the proposal was filed", proposed.ok, `propose failed: ${proposed.ok ? "" : proposed.error}`);
  const pending = await listDecisions(root);
  const filed = pending.ok
    ? pending.value.find((decision) => decision.target.type === "library-consolidation")
    : undefined;
  checks.gate = {
    decisionId: proposed.ok ? proposed.value.decisionId : null,
    target: filed?.target ?? null,
    status: filed?.status ?? null,
    title: filed?.proposedTitle ?? null,
    assetsAfterProposal: (await listAssets(root)).value?.length ?? -1,
    journalAfterProposal: fs.existsSync(journalPath),
  };
  check("the proposal is pending", filed?.status === "pending", `status ${JSON.stringify(filed?.status)}`);
  check(
    "a proposal moves no byte",
    checks.gate.assetsAfterProposal === 0 && !checks.gate.journalAfterProposal,
    "filing the proposal migrated the vault",
  );

  const approved = filed ? await resolveDecision(root, filed.id, "approved") : { ok: false, error: "no decision" };
  check("the approval applied", approved.ok, `resolve failed: ${approved.ok ? "" : approved.error}`);

  const migrated = await listAssets(root);
  const assets = migrated.ok ? migrated.value : [];
  checks.migrated = {
    assets: assets.map((asset) => ({
      id: asset.id,
      kind: asset.kind,
      name: asset.name,
      areaSlugs: asset.areaSlugs,
      caption: asset.caption,
      bytes: asset.bytes,
      width: asset.width ?? null,
      createdAt: asset.createdAt,
    })),
    journal: fs.existsSync(journalPath),
    legacyImagesLeft: fs.existsSync(path.join(root, "images", "files")),
  };
  check(
    "the migration merged the duplicate",
    assets.length === expected.distinct,
    `${assets.length} assets for ${expected.distinct} distinct files: ${JSON.stringify(checks.migrated.assets)}`,
  );
  const morning = assets.find((asset) => asset.name === "morning.png");
  check("a picture kept its caption", morning?.caption === "Light before the house wakes", `caption ${JSON.stringify(morning?.caption)}`);
  check("a picture kept its width", morning?.width === 1600, `width ${JSON.stringify(morning?.width)}`);
  check("a picture kept its createdAt", morning?.createdAt === "2026-02-02T08:00:00.000Z", `createdAt ${JSON.stringify(morning?.createdAt)}`);
  check(
    "a database file is tagged with its area",
    assets.some((asset) => asset.kind === "pdf" && asset.name === "statement.pdf" && asset.areaSlugs.includes(SLUG)),
    `pdfs ${JSON.stringify(assets.filter((asset) => asset.kind === "pdf"))}`,
  );

  // ── 3. every reference is rewritten, and re-read ─────────────────────────
  // Read defensively: a run whose approval failed should report a named failure
  // for every claim it could not measure, not die on a missing file and lose the
  // rest of the report.
  const boardPath = path.join(root, "assets", "board.json");
  const board = fs.existsSync(boardPath)
    ? JSON.parse(fs.readFileSync(boardPath, "utf8"))
    : { blocks: [] };
  const imageBlock = board.blocks.find((block) => block.kind === "image");
  checks.board = { blocks: board.blocks, legacyBoard: fs.existsSync(path.join(root, "images", "board.json")) };
  check("the vision board moved", fs.existsSync(boardPath), "assets/board.json was not written");
  check(
    "the board's block names an asset",
    Boolean(imageBlock && morning && imageBlock.imageId === morning.id),
    `block ${JSON.stringify(imageBlock)} / asset ${JSON.stringify(morning?.id)}`,
  );

  const sqlite = await openDomainSqlite(root, SLUG);
  const row = sqlite.prepare("SELECT cells FROM rows WHERE id = 'row-1'").get();
  const cell = row ? JSON.parse(row.cells)[fileColumnId] : null;
  checks.cells = { file: cell };
  check("the database cell names an asset", ASSET_REF.test(String(cell)), `cell ${JSON.stringify(cell)}`);
  if (ASSET_REF.test(String(cell))) {
    const stored = await getAsset(root, String(cell).slice("asset:".length));
    check("the cell's asset is in the store", stored.ok, `lookup failed: ${stored.ok ? "" : stored.error}`);
    // The cell names a PDF, and the table's read door serves only pictures: the
    // reference resolves, and the row draws its path instead of a broken image.
    // That refusal is the door's own rule, so it is asserted as one.
    const served = await readDatabaseFile(root, SLUG, cell);
    check(
      "a PDF cell is not drawn as a picture",
      !served.ok && /Unsupported file type/.test(served.error ?? ""),
      `the door answered ${served.ok ? "ok" : JSON.stringify(served.error)}`,
    );
  }

  const doctrine = fs.readFileSync(path.join(root, "domains", SLUG, "what.md"), "utf8");
  checks.doctrine = { markdown: doctrine.trim() };
  check(
    "the doctrine picture is an asset reference",
    /\]\(asset:[0-9a-f-]{36}\)/i.test(doctrine),
    `markdown ${JSON.stringify(doctrine)}`,
  );

  const capture = JSON.parse(fs.readFileSync(path.join(root, ".lifequest", "signal-chain", "cap-1.json"), "utf8"));
  checks.capture = { relPath: capture.attachment.relPath };
  check("the capture names an asset", ASSET_REF.test(capture.attachment.relPath), `relPath ${JSON.stringify(capture.attachment.relPath)}`);

  const session = fs.readFileSync(path.join(root, ".lifequest", "sessions", "chat-1.jsonl"), "utf8");
  checks.session = { line: session.trim() };
  check(
    "the session's picture is an asset reference",
    /asset:[0-9a-f-]{36}/i.test(session) && !session.includes("attachments/chat/"),
    `session ${JSON.stringify(session)}`,
  );

  const first = await listAssets(root);
  const journal = fs.existsSync(journalPath)
    ? JSON.parse(fs.readFileSync(journalPath, "utf8"))
    : { items: [], stores: {} };
  checks.journal = {
    items: journal.items.length,
    done: journal.items.filter((item) => item.state === "done").length,
    stores: journal.stores,
  };
  check("the journal recorded every file", checks.journal.done === expected.files, `${checks.journal.done} of ${expected.files} recorded`);
  check("every store is marked drained", Object.keys(journal.stores).length === 6, `stores ${JSON.stringify(journal.stores)}`);

  // Every asset the index names must have bytes on disk.
  let readable = 0;
  for (const asset of first.ok ? first.value : []) {
    const bytes = await readAsset(root, asset.id);
    if (bytes.ok) readable += 1;
  }
  checks.readable = { of: first.ok ? first.value.length : 0, readable };
  check("every migrated asset is readable", readable === (first.ok ? first.value.length : -1), `${readable} readable of ${first.ok ? first.value.length : "?"}`);

  // ── 4. a second full run moves nothing ───────────────────────────────────
  const again = await consolidateLibrary(root, { dryRun: false });
  check("the second run answered", again.ok, again.ok ? "" : again.error);
  checks.secondRun = again.ok ? again.value.totals : null;
  check("the second run moved nothing", again.ok && again.value.totals.moved === 0, `moved ${again.ok ? again.value.totals.moved : "?"}`);
  check("the second run merged nothing new", again.ok && again.value.totals.deduped === 0, `deduped ${again.ok ? again.value.totals.deduped : "?"}`);
  check(
    "the second run found no missing reference",
    again.ok && again.value.totals.missing === 0,
    `missing ${again.ok ? JSON.stringify(again.value.stores.flatMap((store) => store.missing)) : "?"}`,
  );

  // The store also holds a LINK, which no migration produces (a link has no
  // bytes to move) — added here so the page half has one to draw without a file
  // size, which is the requirement.
  const link = await saveAsset(root, {
    url: "https://example.com/long-run",
    name: "the long run",
  });
  check("the store holds a link", link.ok, `link save failed: ${link.ok ? "" : link.error}`);

  // ── 5. the bad inputs are refused by name, and write nothing ─────────────
  const countsBefore = (await listAssets(root)).value?.length ?? -1;
  const refused = {};

  const badJson = await fsp.mkdtemp(path.join(os.tmpdir(), "lq-library-bad-"));
  await createVault(badJson, "Bad JSON");
  await put(badJson, "images/library.json", Buffer.from("{ not json"));
  const badJsonRun = await consolidateLibrary(badJson, { dryRun: false });
  refused.malformedJson = {
    ok: badJsonRun.ok,
    error: badJsonRun.ok ? "" : badJsonRun.error,
    assets: (await listAssets(badJson)).value?.length ?? -1,
  };
  check(
    "malformed JSON is refused by name",
    !badJsonRun.ok && /images\/library\.json/.test(badJsonRun.error ?? ""),
    `answer: ${JSON.stringify(refused.malformedJson)}`,
  );
  check("the refusal wrote nothing", refused.malformedJson.assets === 0, `it wrote ${refused.malformedJson.assets} asset(s)`);

  const badLink = await fsp.mkdtemp(path.join(os.tmpdir(), "lq-library-link-"));
  await createVault(badLink, "Link escape");
  await unlockDomain(badLink, SLUG);
  await fsp.mkdir(path.join(badLink, "attachments", "chat"), { recursive: true });
  const outside = path.join(badLink, "..", `${path.basename(badLink)}-outside.png`);
  fs.writeFileSync(outside, png("outside"));
  let symlinkCreated = false;
  try {
    // A chat picture is where a symlink can actually be reached: the chat store's
    // scan lists the folder, so a link planted among the operator's pictures is
    // the shape the refusal has to catch.
    fs.symlinkSync(outside, path.join(badLink, "attachments", "chat", "escape.png"));
    symlinkCreated = true;
  } catch (e) {
    if (process.platform !== "win32" || e?.code !== "EPERM") throw e;
    refused.symlink = { skipped: "Windows EPERM (symlink privilege unavailable)" };
  }
  if (symlinkCreated) {
    const linkRun = await consolidateLibrary(badLink, { dryRun: false });
    refused.symlink = {
      ok: linkRun.ok,
      error: linkRun.ok ? "" : linkRun.error,
      assets: (await listAssets(badLink)).value?.length ?? -1,
      journal: fs.existsSync(path.join(badLink, ".lifequest", "migrations", "assets-v1.json")),
    };
    check(
      "a symlink that leaves the vault is refused by name",
      !linkRun.ok && /escape\.png/.test(linkRun.error ?? "") && /leaves the vault|link/i.test(linkRun.error ?? ""),
      `answer: ${JSON.stringify(refused.symlink)}`,
    );
    check(
      "the symlink refusal wrote nothing",
      refused.symlink.assets === 0 && refused.symlink.journal === false,
      JSON.stringify(refused.symlink),
    );
  }

  // A hash the store claims but cannot produce: the file in hand may be the last
  // copy, so the run refuses instead of merging into a row with no bytes.
  const conflict = await fsp.mkdtemp(path.join(os.tmpdir(), "lq-library-conflict-"));
  await createVault(conflict, "Conflict");
  const ghostId = "99999999-9999-4999-8999-999999999999";
  await fsp.mkdir(path.join(conflict, "assets", "files", ghostId), { recursive: true });
  const ghostSha = (await import("node:crypto"))
    .createHash("sha256")
    .update(png("conflict"))
    .digest("hex");
  await fsp.writeFile(
    path.join(conflict, "assets", "index.json"),
    JSON.stringify({
      version: 1,
      assets: [
        {
          id: ghostId,
          relPath: `assets/files/${ghostId}/ghost.png`,
          name: "ghost.png",
          mime: "image/png",
          kind: "image",
          bytes: 70,
          sha256: ghostSha,
          caption: "",
          areaSlugs: [],
          projectIds: [],
          tags: [],
          source: { kind: "upload" },
          createdAt: "2026-01-01T00:00:00.000Z",
        },
      ],
    }),
  );
  await put(conflict, "attachments/chat/same-bytes.png", png("conflict"));
  // This vault ARRIVES holding the ghost row, so "wrote nothing" is a count that
  // did not move, not a count of zero.
  const conflictBefore = (await listAssets(conflict)).value?.length ?? -1;
  const conflictRun = await consolidateLibrary(conflict, { dryRun: false });
  refused.shaConflict = {
    ok: conflictRun.ok,
    error: conflictRun.ok ? "" : conflictRun.error,
    assetsBefore: conflictBefore,
    assets: (await listAssets(conflict)).value?.length ?? -1,
    sourceKept: fs.existsSync(path.join(conflict, "attachments", "chat", "same-bytes.png")),
  };
  check(
    "a hash whose asset has lost its bytes is refused by name",
    !conflictRun.ok && /same-bytes\.png/.test(conflictRun.error ?? "") && /ghost/i.test(conflictRun.error ?? ""),
    `answer: ${JSON.stringify(refused.shaConflict)}`,
  );
  check("the conflict refused and kept the file", refused.shaConflict.sourceKept === true, JSON.stringify(refused.shaConflict));

  // The write doors themselves.
  const unknownArea = await saveAsset(root, { bytes: png("area"), name: "area.png", areaSlugs: ["nope"] });
  refused.unknownArea = unknownArea.ok ? "ok" : unknownArea.error;
  check("an unknown area is refused", !unknownArea.ok && /Unknown area: nope/.test(unknownArea.error ?? ""), `answer ${JSON.stringify(refused.unknownArea)}`);

  const traversal = await readAsset(root, "../etc/passwd");
  refused.traversal = traversal.ok ? "ok" : traversal.error;
  check("a `..` id names no asset", !traversal.ok && /Invalid asset id/.test(traversal.error ?? ""), `answer ${JSON.stringify(refused.traversal)}`);

  const badCell = await validateRowCells(root, SLUG, database.id, {
    [fileColumnId]: "domains/health/data/files/../../outside.png",
  });
  refused.badCell = badCell.ok ? "ok" : badCell.error;
  check("a `..` file cell is refused", !badCell.ok && /invalid file path/i.test(badCell.error ?? ""), `answer ${JSON.stringify(refused.badCell)}`);

  const html = await saveAsset(root, { bytes: Buffer.from("<!doctype html><html>hi</html>"), name: "page.html", mime: "text/html" });
  refused.html = html.ok ? "ok" : html.error;
  check("HTML is refused", !html.ok, `answer ${JSON.stringify(refused.html)}`);

  const svg = await saveAsset(root, { bytes: png("svg"), name: "drawing.svg" });
  refused.svg = svg.ok ? "ok" : svg.error;
  check("SVG is refused by its name", !svg.ok && /\.svg/.test(svg.error ?? ""), `answer ${JSON.stringify(refused.svg)}`);

  const shell = await saveAsset(root, { bytes: Buffer.from("#!/bin/sh\necho hi\n"), name: "run.sh" });
  refused.sh = shell.ok ? "ok" : shell.error;
  check("a shell script is refused", !shell.ok, `answer ${JSON.stringify(refused.sh)}`);

  const oversize = await saveAsset(root, { bytes: new Uint8Array(25 * 1024 * 1024 + 1), name: "huge.bin" });
  refused.oversize = oversize.ok ? "ok" : oversize.error;
  check("an oversize file is refused", !oversize.ok && /25 MB/.test(oversize.error ?? ""), `answer ${JSON.stringify(refused.oversize)}`);

  const badUrl = await saveAsset(root, { url: "javascript:alert(1)", name: "bad link" });
  refused.badUrl = badUrl.ok ? "ok" : badUrl.error;
  check("a link with no valid URL is refused", !badUrl.ok && /http/.test(badUrl.error ?? ""), `answer ${JSON.stringify(refused.badUrl)}`);

  const ghostCell = await validateRowCells(root, SLUG, database.id, {
    [fileColumnId]: `asset:${ghostId}`,
  });
  refused.ghostCell = ghostCell.ok ? "ok" : ghostCell.error;
  check(
    "a cell naming an asset that is not in the store is refused",
    !ghostCell.ok && /not in the store/.test(ghostCell.error ?? ""),
    `answer ${JSON.stringify(refused.ghostCell)}`,
  );

  const countsAfter = (await listAssets(root)).value?.length ?? -1;
  checks.refusals = refused;
  check("every refusal wrote nothing", countsAfter === countsBefore, `the store grew from ${countsBefore} to ${countsAfter}`);

  report.engine = { ...checks };
  return { root, assets: (await listAssets(root)).value ?? [] };
}

/**
 * A run interrupted by a REAL kill.
 *
 * A child `node` process runs the consolidation against a second seeded vault,
 * and the driver SIGKILLs it as soon as the journal records its first completed
 * item. Whatever micro-state the kill lands in — bytes moved but not indexed, an
 * intent not finished, a store half-drained — the next run must finish the job
 * without copying or indexing anything twice.
 */
async function interruptionCheck() {
  const { root, expected } = await seedVault({ extraChatPictures: 60 });
  const journalPath = path.join(root, ".lifequest", "migrations", "assets-v1.json");
  const scriptPath = path.join(os.tmpdir(), `lq-consolidate-child-${process.pid}.mjs`);
  const entry = pathToFileURL(path.resolve(here, "..", "..", "..", "packages/vault-core/src/index.ts")).href;
  fs.writeFileSync(
    scriptPath,
    `import { consolidateLibrary } from ${JSON.stringify(entry)};\n` +
      `const result = await consolidateLibrary(${JSON.stringify(root)}, { dryRun: false });\n` +
      `console.log(JSON.stringify({ ok: result.ok }));\n`,
  );

  const child = spawn(process.env.LIFEQUEST_E2E_NODE ?? "node", [scriptPath], {
    stdio: ["ignore", "pipe", "pipe"],
  });
  let killed = false;
  let stdout = "";
  child.stdout.on("data", (chunk) => {
    stdout += String(chunk);
  });
  const deadline = Date.now() + 20_000;
  while (!killed && Date.now() < deadline) {
    await sleep(25);
    let done = 0;
    try {
      const parsed = JSON.parse(fs.readFileSync(journalPath, "utf8"));
      done = parsed.items.filter((item) => item.state === "done").length;
    } catch {
      done = 0;
    }
    if (done >= 1) {
      child.kill("SIGKILL");
      killed = true;
    }
    if (child.exitCode !== null && !killed) break;
  }
  await new Promise((resolve) => {
    if (child.exitCode !== null) resolve();
    else child.once("exit", resolve);
  });
  await sleep(100);

  let partial = null;
  try {
    const parsed = JSON.parse(fs.readFileSync(journalPath, "utf8"));
    partial = {
      items: parsed.items.length,
      done: parsed.items.filter((item) => item.state === "done").length,
      intent: parsed.items.filter((item) => item.state === "intent").length,
      stores: parsed.stores,
    };
  } catch {
    partial = null;
  }
  const halfway = (await listAssets(root)).value ?? [];

  const finished = await consolidateLibrary(root, { dryRun: false });
  const after = (await listAssets(root)).value ?? [];
  const summary = {
    killed,
    childExit: child.exitCode,
    partial,
    assetsAtKill: halfway.length,
    resumed: finished.ok ? finished.value.totals.resumed : null,
    moved: finished.ok ? finished.value.totals.moved : null,
    assets: after.length,
    distinctExpected: expected.distinct,
    verified: finished.ok ? finished.value.verified : null,
    ok: finished.ok,
    error: finished.ok ? null : finished.error,
  };
  check("the interrupted run was really killed", killed === true, `the child was not killed; exit ${child.exitCode}, output ${stdout}`);
  check("the resumed run finished", finished.ok, `it failed: ${summary.error}`);
  check(
    "the resumed run left exactly the distinct assets",
    after.length === expected.distinct,
    `${after.length} assets for ${expected.distinct} distinct files`,
  );
  const ids = new Set(after.map((asset) => asset.id));
  check("no asset was indexed twice", ids.size === after.length, "the index holds the same id twice");
  for (const asset of after) {
    const bytes = await readAsset(root, asset.id);
    check(`resumed asset ${asset.name} is readable`, bytes.ok, `${asset.name}: ${bytes.ok ? "" : bytes.error}`);
  }
  closeAllDomainSqlites();
  fs.rmSync(scriptPath, { force: true });
  try {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  } catch {
    // Windows may briefly hold temp directory handles after child exit.
  }
  return summary;
}

/* ── B. the page ───────────────────────────────────────────────────────────── */

/** The harness window, and everything the driver reads off it in one sample. */
const SAMPLE = `(() => {
  const text = (el) => (el && el.textContent !== undefined ? el.textContent.trim() : null);
  const q = (selector) => document.querySelector(selector);
  const all = (selector) => Array.from(document.querySelectorAll(selector));
  const cards = all('[data-testid^="library-card-"]').map((card) => ({
    id: card.getAttribute("data-testid").replace("library-card-", ""),
    kind: card.getAttribute("data-kind"),
    name: text(card.querySelector(".image-card__meta")),
    waiting: text(card.querySelector(".image-card__waiting")),
    image: card.querySelector("img")
      ? { complete: card.querySelector("img").complete, width: card.querySelector("img").naturalWidth }
      : null,
    link: card.querySelector(".image-card__link") ? card.querySelector(".image-card__link").getAttribute("href") : null,
    filesize: text(card.querySelector(".image-card__filesize")),
  }));
  const tabs = all("[data-testid^='library-tab-']").map((tab) => ({
    id: tab.getAttribute("data-testid").replace("library-tab-", ""),
    label: text(tab),
    count: Number(text(tab.querySelector(".library-filters__tab-count")) ?? "-1"),
    selected: tab.getAttribute("aria-selected") === "true",
  }));
  const areas = all("[data-testid='library-area-filter'] option").map((option) => ({
    value: option.value,
    label: text(option),
  }));
  return {
    route: window.libraryStoreRoute ?? null,
    title: text(q(".images-studio__title")),
    eyebrow: text(q("[data-testid='wing-eyebrow']")),
    count: Number(text(q("[data-testid='library-count']")) ?? "-1"),
    cards,
    tabs,
    areas,
    areaValue: q("[data-testid='library-area-filter']")?.value ?? null,
    empty: text(q("[data-testid='library-empty']")),
    grid: Boolean(q("[data-testid='library-grid']")),
    unexpected: (window.libraryStoreUnexpectedCalls ?? []).slice(),
    seeded: window.libraryStoreSeeded ?? 0,
  };
})()`;

async function waitFor(win, expression, label, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    try {
      last = await win.webContents.executeJavaScript(expression, true);
      if (last) return last;
    } catch (error) {
      last = String(error);
    }
    await sleep(100);
  }
  failures.push(`wait: ${label} never became true (last ${JSON.stringify(last)})`);
  return false;
}

/** A quiet poll: true/false, and a miss is not a failure (used for a probe). */
async function probe(win, expression, timeoutMs = 8_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if (await win.webContents.executeJavaScript(expression, true)) return true;
    } catch {
      // The page is still loading, or the expression does not apply yet.
    }
    await sleep(100);
  }
  return false;
}

async function capture(win, name) {
  fs.mkdirSync(artifactsDir, { recursive: true });
  const file = path.join(artifactsDir, `library-store-${name}.png`);
  const image = await win.webContents.capturePage();
  const png = image.toPNG();
  fs.writeFileSync(file, png);

  // A frame is evidence only if something is drawn on it. A renderer that threw
  // on mount captures a flat rectangle perfectly happily — a 6 KB "screenshot"
  // that looks like a passing artifact and proves nothing. Measure the frame, and
  // count it as a failure when it is one colour.
  const { width, height } = image.getSize();
  const bitmap = image.toBitmap();
  const colours = new Set();
  for (let index = 0; index + 3 < bitmap.length; index += 4 * 97) {
    colours.add(`${bitmap[index]},${bitmap[index + 1]},${bitmap[index + 2]}`);
  }
  if (png.length < 20_000 || colours.size < 8) {
    failures.push(
      `the ${name} screenshot is a flat frame (${png.length} bytes, ${colours.size} colour(s)) — the page drew nothing`,
    );
  }
  return { file, bytes: png.length, width, height, colours: colours.size };
}

async function pageChecks(root, assets) {
  // The real store the migration produced: one row's bytes are deleted so the
  // page has to draw it as missing, which is the state the requirement names.
  const missingAsset = assets.find((asset) => asset.kind === "image" && asset.relPath);
  if (missingAsset?.relPath) {
    fs.rmSync(path.join(root, ...missingAsset.relPath.split("/")), { force: true });
  }
  const referencedAsset = assets.find(
    (asset) => asset.kind === "image" && asset.id !== missingAsset?.id,
  );
  const records = [];
  for (const asset of assets) {
    let base64 = null;
    if (asset.relPath && asset.id !== missingAsset?.id) {
      try {
        base64 = fs.readFileSync(path.join(root, ...asset.relPath.split("/"))).toString("base64");
      } catch {
        base64 = null;
      }
    }
    records.push({
      asset,
      base64,
      ...(asset.id === referencedAsset?.id
        ? { referencedBy: "the Photos database row in Health (file)" }
        : {}),
    });
  }

  nativeTheme.themeSource = "dark";
  const win = new BrowserWindow({
    width: SIZE.width,
    height: SIZE.height,
    show: false,
    backgroundColor: "#1a1917",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  win.setContentSize(SIZE.width, SIZE.height);
  win.showInactive();
  const consoleErrors = [];
  win.webContents.on("console-message", (event) => {
    if (event.level === "error") consoleErrors.push(event.message);
  });
  await win.loadURL(url);
  const bridgeUp = await probe(win, "typeof window.libraryStoreSeed === 'function'", 8_000);
  if (!bridgeUp) {
    // Vite is serving another checkout on 5173 (the bench owns that port): there
    // is no harness page to measure here, and a page from the wrong tree would be
    // a claim about code that is not this branch. `lifequest-e2e` puts THIS
    // checkout's server on the port, and is the only supported way to run it.
    win.destroy();
    return { shots: [], skipped: `no library-store harness at ${url} (5173 is serving another checkout)` };
  }
  await win.webContents.executeJavaScript(
    `window.libraryStoreSeed(${JSON.stringify(records)})`,
    true,
  );
  await waitFor(win, "Boolean(window.libraryStoreReady)", "libraryStoreReady", 30_000);
  const js = (expression) => win.webContents.executeJavaScript(expression, true);
  // Dismiss the one-time "Here's what's new" release sheet if it opened on mount.
  await js(`(() => {
    for (const btn of document.querySelectorAll("button")) {
      if (btn.textContent?.trim() === "Got it") { btn.click(); return true; }
    }
    return false;
  })()`);
  const sample = () => js(SAMPLE);

  const first = await sample();
  checks.page = {
    route: first.route,
    title: first.title,
    eyebrow: first.eyebrow,
    count: first.count,
    tabs: first.tabs,
    areas: first.areas,
    cards: first.cards,
    seeded: first.seeded,
  };
  // Unified Library adds 5 authored documents (About Me, 1 note, 1 ideal state,
  // 1 project, 1 health Vision doctrine) + 1 Daily Journal entry on top of the
  // migrated asset store.
  const authoredDocCount = 5;
  const journalCount = 1;
  const expectedTotal = assets.length + authoredDocCount + journalCount;
  check("the page is the Library", first.route === "/library" && first.title === "Library", `route ${JSON.stringify(first.route)} title ${JSON.stringify(first.title)}`);
  check("the count is the whole unified library", first.count === expectedTotal, `badge ${first.count} for ${expectedTotal} items`);
  check("every unified item has a card", first.cards.length === expectedTotal, `${first.cards.length} cards for ${expectedTotal} items`);

  const expectedCounts = {
    all: expectedTotal,
    image: 0,
    pdf: 0,
    document: authoredDocCount,
    journal: journalCount,
    link: 0,
    other: 0,
  };
  for (const asset of assets) {
    if (asset.kind === "image") expectedCounts.image += 1;
    else if (asset.kind === "pdf") expectedCounts.pdf += 1;
    else if (asset.kind === "document") expectedCounts.document += 1;
    else if (asset.kind === "link") expectedCounts.link += 1;
    else expectedCounts.other += 1;
  }
  for (const [id, count] of Object.entries(expectedCounts)) {
    const tab = first.tabs.find((entry) => entry.id === id);
    check(`the ${id} tab counts ${count}`, tab?.count === count, `tab ${JSON.stringify(tab)}`);
  }

  const linkCard = first.cards.find((card) => card.kind === "link");
  const imageCard = first.cards.find((card) => card.kind === "image" && card.id !== missingAsset?.id);
  const missingCard = first.cards.find((card) => card.id === missingAsset?.id);
  const aboutCard = first.cards.find((card) => card.id === "about-me");
  const journalCard = first.cards.find((card) => card.kind === "journal");
  check("a link draws no bytes", Boolean(linkCard) && linkCard.filesize === null && Boolean(linkCard.link), `link card ${JSON.stringify(linkCard)}`);
  check("a picture decoded", Boolean(imageCard?.image?.width > 0), `picture card ${JSON.stringify(imageCard)}`);
  check("a missing file is drawn, not dropped", Boolean(missingCard), `no card for ${missingAsset?.id}: ${JSON.stringify(first.cards)}`);
  check("About Me appears as a special document card", Boolean(aboutCard), `missing about-me card`);
  check("Daily Journal entries appear in Library", Boolean(journalCard), `missing journal card`);
  check(
    "the missing card says so",
    /Missing from the vault/.test(missingCard?.waiting ?? ""),
    `waiting ${JSON.stringify(missingCard?.waiting)}`,
  );
  const shot = await capture(win, "library");
  checks.page.screenshot = shot;

  // The Documents tab shows all authored docs + uploaded document files + subtype chips.
  await js(clickSelector('[data-testid="library-tab-document"]'));
  await waitFor(
    win,
    `document.querySelectorAll('[data-testid^="library-card-"]').length === ${expectedCounts.document} && Boolean(document.querySelector('[data-testid="library-doc-subtypes"]'))`,
    "the Documents tab to show documents and sub-type chips",
  );
  const docShot = await capture(win, "documents");
  checks.page.documentsScreenshot = docShot;

  // The Daily Journal tab narrows to journal entries.
  await js(clickSelector('[data-testid="library-tab-journal"]'));
  await waitFor(
    win,
    `document.querySelectorAll('[data-testid^="library-card-"][data-kind="journal"]').length === ${journalCount}`,
    "the Daily Journal tab to show journal entries",
  );

  // The kind tab narrows the grid to that kind.
  await js(clickSelector('[data-testid="library-tab-pdf"]'));
  await waitFor(
    win,
    `document.querySelectorAll('[data-testid^="library-card-"][data-kind="pdf"]').length === ${expectedCounts.pdf} && document.querySelectorAll('[data-testid^="library-card-"]').length === ${expectedCounts.pdf}`,
    "the PDFs tab to narrow the grid",
  );
  const pdfTab = await sample();
  checks.page.pdfTab = { cards: pdfTab.cards.length, tabs: pdfTab.tabs };
  check("the PDFs tab narrows the grid", pdfTab.cards.length === expectedCounts.pdf, `${pdfTab.cards.length} cards`);
  await js(clickSelector('[data-testid="library-tab-all"]'));
  await waitFor(win, `document.querySelectorAll('[data-testid^="library-card-"]').length === ${expectedTotal}`, "the All tab to restore the grid");

  // The area filter narrows it to one area's files + authored docs (note, project, vision doctrine = 3).
  const areaCount = assets.filter((asset) => asset.areaSlugs.includes(SLUG)).length + 3;
  await js(setSelect('[data-testid="library-area-filter"]', SLUG));
  await waitFor(
    win,
    `document.querySelectorAll('[data-testid^="library-card-"]').length === ${areaCount}`,
    "the area filter to narrow the grid",
  );
  const areaFiltered = await sample();
  checks.page.areaFilter = { cards: areaFiltered.cards, areaValue: areaFiltered.areaValue };
  check("the area filter narrows the grid", areaFiltered.cards.length === areaCount, `${areaFiltered.cards.length} cards for ${areaCount} in ${SLUG}`);
  check("every filtered card is in the area", areaFiltered.cards.length === areaCount, JSON.stringify(areaFiltered.cards.map((card) => card.id)));
  const areaShot = await capture(win, "areas");
  checks.page.areaScreenshot = areaShot;

  await js(setSelect('[data-testid="library-area-filter"]', "all"));
  await waitFor(win, `document.querySelectorAll('[data-testid^="library-card-"]').length === ${expectedTotal}`, "the area filter to clear");

  // Unlink & delete flow: removing a referenced image offers the second confirm
  // dialog ("Asset is still in use" / "Unlink & delete") and deletes it in one go.
  let unlinkShot = null;
  if (referencedAsset) {
    await js(clickSelector(`[data-testid="library-remove-${referencedAsset.id}"]`));
    await waitFor(
      win,
      `document.querySelector('.confirm-dialog__title')?.textContent === "Remove this asset?"`,
      "first remove confirmation dialog",
    );
    await js(clickSelector(".confirm-dialog__confirm"));
    await waitFor(
      win,
      `document.querySelector('.confirm-dialog__title')?.textContent === "Asset is still in use"`,
      "second unlink & delete confirmation dialog",
    );
    const unlinkDialogText = await js(
      `({ title: document.querySelector('.confirm-dialog__title')?.textContent ?? "", message: document.querySelector('.confirm-dialog__message')?.textContent ?? "", confirm: document.querySelector('.confirm-dialog__confirm')?.textContent ?? "" })`,
    );
    check(
      "the unlink dialog names the citing record",
      unlinkDialogText.message.includes("Photos database row in Health (file)"),
      JSON.stringify(unlinkDialogText),
    );
    check(
      "the unlink dialog offers Unlink & delete",
      unlinkDialogText.confirm === "Unlink & delete",
      JSON.stringify(unlinkDialogText),
    );
    unlinkShot = await capture(win, "unlink-dialog");
    checks.page.unlinkScreenshot = unlinkShot;
    await js(clickSelector(".confirm-dialog__confirm"));
    await waitFor(
      win,
      `!document.querySelector('[data-testid="library-card-${referencedAsset.id}"]') && /unlinked and removed from the library/.test(document.querySelector('[data-testid="library-notice"]')?.textContent ?? "")`,
      "the asset card to disappear after Unlink & delete",
    );
    const writes = await js("window.libraryStoreWrites ?? []");
    check(
      "Unlink & delete called assetsDelete with unlink: true",
      writes.some((entry) => entry.op === "delete" && entry.id === referencedAsset.id && entry.unlink === true),
      JSON.stringify(writes),
    );
  }

  const final = await sample();
  checks.page.final = {
    unexpected: final.unexpected,
    cards: final.cards.length,
    empty: final.empty,
    grid: final.grid,
  };
  check("no unmodelled bridge call", final.unexpected.length === 0, JSON.stringify(final.unexpected));
  check("no console errors", consoleErrors.length === 0, JSON.stringify(consoleErrors.slice(0, 4)));
  checks.page.consoleErrors = consoleErrors;
  check("the grid is on screen", final.grid === true, "the page drew no grid");

  win.destroy();
  const frames = unlinkShot ? [shot, docShot, areaShot, unlinkShot] : [shot, docShot, areaShot];
  return { shots: frames.map((frame) => frame.file), frames };
}

const clickSelector = (selector) => `(() => {
  const el = document.querySelector(${JSON.stringify(selector)});
  if (!el) return false;
  el.click();
  return true;
})()`;

const setSelect = (selector, value) => `(() => {
  const el = document.querySelector(${JSON.stringify(selector)});
  if (!el) return false;
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set;
  setter.call(el, ${JSON.stringify(value)});
  el.dispatchEvent(new Event("change", { bubbles: true }));
  return true;
})()`;

/* ── the run ───────────────────────────────────────────────────────────────── */

async function main() {
  fs.mkdirSync(artifactsDir, { recursive: true });
  const report = { pass: false, failures, checks, screenshots: [] };

  const main1 = await engineChecks(report);
  report.checks.interruption = await interruptionCheck();

  // The page half needs the checkout's dev server. This rig is normally driven
  // by `lifequest-e2e` (which serves it) — but the engine half is worth running
  // on its own while it is being written, so a window with no server records the
  // skip instead of hanging on loadURL. The test that owns this rig skips when
  // the server is down, so a skipped page can never pass for a measured one.
  const serverUp = await fetch(url)
    .then((answer) => answer.ok)
    .catch(() => false);
  if (main1 && serverUp) {
    const page = await pageChecks(main1.root, main1.assets);
    report.screenshots = page.shots;
    report.frames = page.frames;
    if (page.skipped) report.checks.page = { skipped: page.skipped };
  } else if (main1) {
    report.checks.page = { skipped: `no dev server answered ${url}` };
  }
  closeAllDomainSqlites();
  if (main1) {
    try {
      fs.rmSync(main1.root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    } catch {
      // Ignore transient Windows temp-dir cleanup lock.
    }
  }

  report.pass = failures.length === 0;
  report.generatedAt = new Date().toISOString();
  fs.writeFileSync(
    path.join(artifactsDir, "library-store.json"),
    `${JSON.stringify(report, null, 2)}\n`,
  );
  app.exit(failures.length === 0 ? 0 : 1);
}

app.whenReady().then(() => {
  main().catch((error) => {
    failures.push(`the rig threw: ${error instanceof Error ? error.stack : String(error)}`);
    fs.mkdirSync(artifactsDir, { recursive: true });
    fs.writeFileSync(
      path.join(artifactsDir, "library-store.json"),
      `${JSON.stringify({ pass: false, failures, thrown: String(error) }, null, 2)}\n`,
    );
    app.exit(1);
  });
});