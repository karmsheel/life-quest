/**
 * A digital twin of the two services the adapter transport integrates with:
 * Google Sheets (v4) and Notion (v1).
 *
 * WHY THIS FILE EXISTS
 *
 * `adapter-transport.ts` reaches real hosts, so until now nothing could prove a
 * sync worked without a token, a spreadsheet and a Notion database — and no rig
 * could assert what the remote actually received. This server answers the same
 * routes the transport calls, in-process, on loopback:
 *
 *   GET   /v4/spreadsheets/:id/values/:range      → { values }
 *   PUT   /v4/spreadsheets/:id/values/:range      → { updatedRange }
 *   POST  /v1/databases/:id/query                 → { results, has_more }
 *   PATCH /v1/pages/:id                           → the page, merged or archived
 *
 * A database under test points both bases at this server
 * (`LIFEQUEST_E2E={"adapters":{"googleSheet":…,"notion":…}}`, or
 * `setAdapterBaseUrls` when the test imports the transport directly) and the
 * app is none the wiser.
 *
 * Every request is recorded — method, path, query, Authorization header and
 * body — so a test can assert the exchange rather than the app's own opinion of
 * it. The log is the evidence: a route the twin never saw is a call that did not
 * happen, and a route it refused is a call to something that is not real.
 *
 * Usage:
 *
 *   const twin = await startServicesTwin({
 *     sheets: { "sheet-1": [["external_id", "description", "amount"], ["s-1", "Coffee", "42"]] },
 *     notion: { "db-1": [notionPage("n-1", { external_id: "n-1", description: "Rent", amount: 700 })] },
 *   });
 *   twin.url // http://127.0.0.1:<port>, both bases
 *   twin.requests // what arrived
 *   twin.state // what the remote now holds
 *   await twin.close();
 */
import http from "node:http";

/**
 * One Notion page in the shape `pullNotion` parses: a property per column, each
 * carrying its own type. Strings become `rich_text`, numbers `number`.
 */
export function notionPage(id, cells) {
  const properties = {};
  for (const [key, value] of Object.entries(cells)) {
    if (typeof value === "number") {
      properties[key] = { type: "number", number: value };
    } else if (typeof value === "boolean") {
      properties[key] = { type: "checkbox", checkbox: value };
    } else {
      properties[key] = {
        type: "rich_text",
        rich_text: [{ plain_text: String(value) }],
      };
    }
  }
  return { object: "page", id, properties, archived: false };
}

/** The cells `pullNotion` would read out of a page — also what a filter matches on. */
export function cellsOfPage(page) {
  const cells = {};
  for (const [key, prop] of Object.entries(page.properties ?? {})) {
    if (prop.type === "title") cells[key] = prop.title?.[0]?.plain_text ?? "";
    else if (prop.type === "rich_text") cells[key] = prop.rich_text?.[0]?.plain_text ?? "";
    else if (prop.type === "number") cells[key] = prop.number == null ? "" : String(prop.number);
    else if (prop.type === "select") cells[key] = prop.select?.name ?? "";
    else if (prop.type === "date") cells[key] = prop.date?.start ?? "";
    else if (prop.type === "checkbox") cells[key] = prop.checkbox ? "true" : "false";
    else cells[key] = "";
  }
  return cells;
}

/** `A2:D2` → 2. The only part of a Sheets range this twin needs. */
function rowOfRange(range) {
  const match = /^[A-Z]+(\d+)/.exec(range ?? "");
  return match ? Number(match[1]) : null;
}

function json(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json",
    "content-length": Buffer.byteLength(payload),
  });
  res.end(payload);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      if (!raw) return resolve(null);
      try {
        resolve(JSON.parse(raw));
      } catch (error) {
        reject(error);
      }
    });
    req.on("error", reject);
  });
}

/**
 * Start the twin. Both services share one port because their route prefixes do
 * not collide (`/v4/spreadsheets` versus `/v1/...`), which keeps a rig's
 * environment to one url.
 *
 * `sheets` is keyed by spreadsheet id and holds the values grid; `notion` is
 * keyed by database id and holds its pages. Unknown ids answer 404, because a
 * sync that invented an id should fail loudly rather than pull an empty list.
 */
export async function startServicesTwin(seed = {}) {
  const state = {
    sheets: structuredClone(seed.sheets ?? {}),
    notion: structuredClone(seed.notion ?? {}),
  };
  /** Every request, in order: what the transport dialled and what it sent. */
  const requests = [];

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const entry = {
      method: req.method,
      path: url.pathname,
      query: url.search ? Object.fromEntries(url.searchParams) : {},
      authorization: req.headers.authorization ?? null,
      body: null,
      status: 0,
    };
    requests.push(entry);

    try {
      entry.body = await readBody(req);
    } catch {
      entry.status = 400;
      json(res, 400, { error: "body is not JSON" });
      return;
    }

    const sheetMatch = /^\/v4\/spreadsheets\/([^/]+)\/values\/(.+)$/.exec(url.pathname);
    if (sheetMatch) {
      const [, spreadsheetId, range] = sheetMatch.map((part) => decodeURIComponent(part));
      const grid = state.sheets[spreadsheetId];
      if (!grid) {
        entry.status = 404;
        json(res, 404, { error: { code: 404, message: `no spreadsheet ${spreadsheetId}` } });
        return;
      }
      if (entry.method === "GET") {
        entry.status = 200;
        json(res, 200, { range, majorDimension: "ROWS", values: grid });
        return;
      }
      if (entry.method === "PUT") {
        const row = rowOfRange(range);
        const values = entry.body?.values?.[0];
        if (!row || !Array.isArray(values)) {
          entry.status = 400;
          json(res, 400, { error: { code: 400, message: "PUT needs a row range and values" } });
          return;
        }
        // A range past the end appends: the transport computes the row from a
        // read, so a mismatch means the remote grew between read and write.
        grid[row - 1] = values.map((value) => String(value));
        entry.status = 200;
        json(res, 200, {
          spreadsheetId,
          updatedRange: range,
          updatedRows: 1,
          updatedCells: values.length,
        });
        return;
      }
      entry.status = 405;
      json(res, 405, { error: { code: 405, message: `${entry.method} not mirrored` } });
      return;
    }

    const queryMatch = /^\/v1\/databases\/([^/]+)\/query$/.exec(url.pathname);
    if (queryMatch && entry.method === "POST") {
      const databaseId = decodeURIComponent(queryMatch[1]);
      const pages = state.notion[databaseId];
      if (!pages) {
        entry.status = 404;
        json(res, 404, { error: { code: 404, message: `no database ${databaseId}` } });
        return;
      }
      const filter = entry.body?.filter;
      const results = pages.filter((page) => {
        if (!filter) return true;
        const wanted = filter.rich_text?.equals ?? filter.title?.equals;
        if (!filter.property || wanted == null) return true;
        return cellsOfPage(page)[filter.property] === wanted;
      });
      entry.status = 200;
      json(res, 200, {
        object: "list",
        results: results.map((page) => ({ ...page, archived: page.archived === true })),
        has_more: false,
        next_cursor: null,
      });
      return;
    }

    const pageMatch = /^\/v1\/pages\/([^/]+)$/.exec(url.pathname);
    if (pageMatch && entry.method === "PATCH") {
      const pageId = decodeURIComponent(pageMatch[1]);
      let page = null;
      for (const pages of Object.values(state.notion)) {
        page = pages.find((candidate) => candidate.id === pageId) ?? null;
        if (page) break;
      }
      if (!page) {
        entry.status = 404;
        json(res, 404, { error: { code: 404, message: `no page ${pageId}` } });
        return;
      }
      if (entry.body?.archived === true) {
        page.archived = true;
      }
      for (const [key, value] of Object.entries(entry.body?.properties ?? {})) {
        // Notion answers a written rich_text run with its `plain_text` filled
        // in; a twin that stored the request verbatim would answer "" and a
        // reader would call a correct write lossy.
        const richText = (value.rich_text ?? []).map((run) => ({
          ...run,
          plain_text: run.plain_text ?? run.text?.content ?? "",
        }));
        page.properties[key] = { type: "rich_text", rich_text: richText };
      }
      entry.status = 200;
      json(res, 200, { object: "page", id: page.id, properties: page.properties, archived: page.archived === true });
      return;
    }

    // Anything else is a call the twin does not mirror: recorded, refused.
    entry.status = 404;
    json(res, 404, { error: { code: 404, message: `not mirrored: ${entry.method} ${url.pathname}` } });
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });

  const { port } = server.address();
  return {
    /** Both bases: the app's endpoint map points `googleSheet` and `notion` here. */
    url: `http://127.0.0.1:${port}`,
    port,
    state,
    requests,
    /** The routes the transport dialled, in order, as `METHOD path`. */
    routes() {
      return requests.map((request) => `${request.method} ${request.path}`);
    },
    close() {
      return new Promise((resolve) => server.close(resolve));
    },
  };
}
