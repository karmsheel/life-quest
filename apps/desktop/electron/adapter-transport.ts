import type { AdapterKind, AdapterTransport, Result, RemotePull } from "@lifequest/vault-core";
import { fetchPublicText } from "@lifequest/vault-core";
import {
  adapterBaseUrls,
  adapterEgressAllowPrivateNetwork,
} from "./adapter-endpoints.ts";
import { secretFetch } from "./secret-transport.ts";

const FETCH_TIMEOUT_MS = 15_000;

/**
 * A URL adapter's answer is read through the shared egress guard (https,
 * public addresses only, manual re-checked redirects, streamed byte cap).
 * 32 MB is well above INGEST_MAX_ROWS × INGEST_MAX_COLUMNS of small cells and
 * still bounded: the old code called `res.json()` on an unbounded body.
 */
const ADAPTER_MAX_RESPONSE_BYTES = 32 * 1024 * 1024;

function fetchWithTimeout(
  url: string,
  baseUrl: string,
  token: string,
  init?: RequestInit,
): Promise<Response> {
  return secretFetch({
    url,
    endpointBase: baseUrl,
    binding: { boundEndpoint: baseUrl, resolveSecret: () => token },
    init,
    timeoutMs: FETCH_TIMEOUT_MS,
  });
}

/**
 * A Sheets v4 `values` URL for one spreadsheet. The base comes from
 * `adapter-endpoints.ts` rather than a literal host, so the E2E seam can point
 * this transport at a digital twin and a sync can be proven offline.
 */
function sheetValuesUrl(spreadsheetId: string, tail: string): string {
  return `${adapterBaseUrls().googleSheet}/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${tail}`;
}

/** A Notion v1 URL. Same reason as `sheetValuesUrl`. */
function notionUrl(pathname: string): string {
  return `${adapterBaseUrls().notion}/v1/${pathname}`;
}

/**
 * Row cells keyed by the REMOTE's own column name.
 *
 * A vault row is keyed by column id (`randomUUID()`), and the remote knows its
 * columns by the source name the mapping recorded. A push that skipped this
 * translation wrote uuid property names into Notion and blanks into the sheet,
 * so the round trip damaged the remote copy while the sync reported success.
 *
 * No mapping (a caller that never pulled) leaves the cells as they came: the
 * keys are then the remote's names by construction.
 */
function cellsBySource(
  cells: Record<string, string>,
  columns?: Array<{ source: string; columnId: string }>,
): Record<string, string> {
  if (!columns || columns.length === 0) return cells;
  const bySource: Record<string, string> = {};
  for (const { source, columnId } of columns) {
    if (!source) continue;
    const value = cells[columnId];
    bySource[source] = value == null ? "" : String(value);
  }
  return bySource;
}

// KAR-59 adapter transport — real HTTP lives only here.
// Implements AdapterTransport from vault-core.

export const adapterTransport: AdapterTransport = {
  async pull(input: {
    kind: AdapterKind;
    bindingId: string;
    secret: string;
  }): Promise<Result<RemotePull>> {
    try {
      if (input.kind === "google-sheet") {
        return pullGoogleSheet(input.bindingId, input.secret);
      }
      if (input.kind === "notion") {
        return pullNotion(input.bindingId, input.secret);
      }
      if (input.kind === "url") {
        return pullUrl(input.secret);
      }
      return { ok: false, error: `Unknown adapter kind: ${input.kind}` };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  },

  async pushRow(input: {
    kind: AdapterKind;
    bindingId: string;
    secret: string;
    externalId: string;
    cells: Record<string, string>;
    columns?: Array<{ source: string; columnId: string }>;
  }): Promise<Result<true>> {
    try {
      if (input.kind === "google-sheet") {
        return pushGoogleSheet(
          input.bindingId,
          input.secret,
          input.externalId,
          input.cells,
          input.columns,
        );
      }
      if (input.kind === "notion") {
        return pushNotion(
          input.bindingId,
          input.secret,
          input.externalId,
          input.cells,
          input.columns,
        );
      }
      if (input.kind === "url") {
        return pushUrl(input.secret, input.externalId, input.cells);
      }
      return { ok: false, error: `Unknown adapter kind: ${input.kind}` };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  },

  async deleteRow(input: {
    kind: AdapterKind;
    bindingId: string;
    secret: string;
    externalId: string;
  }): Promise<Result<true>> {
    try {
      if (input.kind === "google-sheet") {
        // Sheets API doesn't have a direct "delete row" — return error per spec
        return { ok: false, error: "Delete not supported for Google Sheets" };
      }
      if (input.kind === "notion") {
        return deleteNotion(input.bindingId, input.secret, input.externalId);
      }
      if (input.kind === "url") {
        return deleteUrl(input.secret, input.externalId);
      }
      return { ok: false, error: `Unknown adapter kind: ${input.kind}` };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  },
};

// ─── Google Sheets ───

async function pullGoogleSheet(
  spreadsheetId: string,
  token: string,
): Promise<Result<RemotePull>> {
  const url = sheetValuesUrl(spreadsheetId, "A1:ZZ");
  const res = await fetchWithTimeout(url, adapterBaseUrls().googleSheet, token);
  if (!res.ok) {
    return { ok: false, error: `Google Sheets API error: ${res.status}` };
  }
  const data = (await res.json()) as {
    values?: string[][];
  };
  if (!data.values || data.values.length === 0) {
    return { ok: false, error: "Sheet is empty" };
  }

  const [headers, ...rows] = data.values;
  if (!headers || headers.length === 0) {
    return { ok: false, error: "No columns in sheet" };
  }

  const columns = headers.map((h, i) => h || `col_${i + 1}`);
  const outRows = rows.map((row, rowIdx) => {
    const cells: Record<string, string> = {};
    for (let i = 0; i < columns.length; i++) {
      cells[columns[i]!] = row[i] ?? "";
    }
    return {
      externalId: cells["external_id"] || `row:${rowIdx + 1}`,
      cells,
    };
  });

  return { ok: true, value: { columns, rows: outRows } };
}

async function pushGoogleSheet(
  spreadsheetId: string,
  token: string,
  externalId: string,
  cells: Record<string, string>,
  columns?: Array<{ source: string; columnId: string }>,
): Promise<Result<true>> {
  // Find the row by external_id column, then update it
  const readUrl = sheetValuesUrl(spreadsheetId, "A1:ZZ");
  const readRes = await fetchWithTimeout(readUrl, adapterBaseUrls().googleSheet, token);
  if (!readRes.ok) {
    return { ok: false, error: `Google Sheets read error: ${readRes.status}` };
  }
  const readData = (await readRes.json()) as { values?: string[][] };
  if (!readData.values || readData.values.length === 0) {
    return { ok: false, error: "Sheet is empty" };
  }

  const headers = readData.values[0]!;
  const eidIdx = headers.findIndex((h) => h === "external_id");
  if (eidIdx === -1) {
    return { ok: false, error: "No external_id column in sheet" };
  }

  const rowIdx = readData.values.findIndex(
    (row, i) => i > 0 && row[eidIdx] === externalId,
  );
  if (rowIdx === -1) {
    return { ok: false, error: `Row not found: ${externalId}` };
  }

  // Update the row
  const range = `A${rowIdx + 1}:${String.fromCharCode(65 + headers.length - 1)}${rowIdx + 1}`;
  const updateUrl = sheetValuesUrl(spreadsheetId, `${range}?valueInputOption=RAW`);
  const bySource = cellsBySource(cells, columns);
  // The header order is the remote's, so each value is looked up by the name
  // that row of the sheet carries — never by position.
  const body = { values: [headers.map((h) => bySource[h] ?? "")] };
  const updateRes = await fetchWithTimeout(
    updateUrl,
    adapterBaseUrls().googleSheet,
    token,
    {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    },
  );
  if (!updateRes.ok) {
    return { ok: false, error: `Google Sheets update error: ${updateRes.status}` };
  }
  return { ok: true, value: true };
}

// ─── Notion ───

async function pullNotion(
  databaseId: string,
  token: string,
): Promise<Result<RemotePull>> {
  const url = notionUrl(`databases/${encodeURIComponent(databaseId)}/query`);
  const res = await fetchWithTimeout(url, adapterBaseUrls().notion, token, {
    method: "POST",
    headers: {
      "Notion-Version": "2022-06-28",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ page_size: 100 }),
  });
  if (!res.ok) {
    return { ok: false, error: `Notion API error: ${res.status}` };
  }
  const data = (await res.json()) as {
    results?: Array<{
      id: string;
      properties: Record<string, { type: string; title?: Array<{ plain_text?: string }>; rich_text?: Array<{ plain_text?: string }>; number?: number | null; select?: { name?: string } | null; date?: { start?: string } | null; checkbox?: boolean }>;
    }>;
    has_more?: boolean;
    next_cursor?: string;
  };

  if (!data.results || data.results.length === 0) {
    return { ok: true, value: { columns: [], rows: [] } };
  }

  // Collect all property names as columns
  const colSet = new Set<string>();
  for (const page of data.results) {
    for (const key of Object.keys(page.properties)) {
      colSet.add(key);
    }
  }
  const columns = Array.from(colSet);

  const outRows = data.results.map((page) => {
    const cells: Record<string, string> = {};
    for (const [key, prop] of Object.entries(page.properties)) {
      if (prop.type === "title" && prop.title?.[0]?.plain_text) {
        cells[key] = prop.title[0].plain_text;
      } else if (prop.type === "rich_text" && prop.rich_text?.[0]?.plain_text) {
        cells[key] = prop.rich_text[0].plain_text;
      } else if (prop.type === "number" && prop.number != null) {
        cells[key] = String(prop.number);
      } else if (prop.type === "select" && prop.select?.name) {
        cells[key] = prop.select.name;
      } else if (prop.type === "date" && prop.date?.start) {
        cells[key] = prop.date.start;
      } else if (prop.type === "checkbox") {
        cells[key] = prop.checkbox ? "true" : "false";
      } else {
        cells[key] = "";
      }
    }
    return { externalId: page.id, cells };
  });

  return { ok: true, value: { columns, rows: outRows } };
}

async function pushNotion(
  databaseId: string,
  token: string,
  externalId: string,
  cells: Record<string, string>,
  columns?: Array<{ source: string; columnId: string }>,
): Promise<Result<true>> {
  // Find the page by external_id property
  const searchUrl = notionUrl(`databases/${encodeURIComponent(databaseId)}/query`);
  const searchRes = await fetchWithTimeout(searchUrl, adapterBaseUrls().notion, token, {
    method: "POST",
    headers: {
      "Notion-Version": "2022-06-28",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      filter: {
        property: "external_id",
        rich_text: { equals: externalId },
      },
    }),
  });
  if (!searchRes.ok) {
    return { ok: false, error: `Notion search error: ${searchRes.status}` };
  }
  const searchData = (await searchRes.json()) as {
    results?: Array<{ id: string }>;
  };
  if (!searchData.results || searchData.results.length === 0) {
    return { ok: false, error: `Page not found: ${externalId}` };
  }
  const pageId = searchData.results[0]!.id;

  // Property names are the remote's; the values arrive keyed by column id.
  // `content` is typed as a string by Notion, and a number cell (an amount)
  // reached it as a raw number before this.
  const properties: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(cellsBySource(cells, columns))) {
    properties[key] = { rich_text: [{ text: { content: String(value) } }] };
  }

  const updateUrl = notionUrl(`pages/${encodeURIComponent(pageId)}`);
  const updateRes = await fetchWithTimeout(updateUrl, adapterBaseUrls().notion, token, {
    method: "PATCH",
    headers: {
      "Notion-Version": "2022-06-28",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ properties }),
  });
  if (!updateRes.ok) {
    return { ok: false, error: `Notion update error: ${updateRes.status}` };
  }
  return { ok: true, value: true };
}

async function deleteNotion(
  databaseId: string,
  token: string,
  externalId: string,
): Promise<Result<true>> {
  const searchUrl = notionUrl(`databases/${encodeURIComponent(databaseId)}/query`);
  const searchRes = await fetchWithTimeout(searchUrl, adapterBaseUrls().notion, token, {
    method: "POST",
    headers: {
      "Notion-Version": "2022-06-28",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      filter: {
        property: "external_id",
        rich_text: { equals: externalId },
      },
    }),
  });
  if (!searchRes.ok) {
    return { ok: false, error: `Notion search error: ${searchRes.status}` };
  }
  const searchData = (await searchRes.json()) as {
    results?: Array<{ id: string }>;
  };
  if (!searchData.results || searchData.results.length === 0) {
    return { ok: false, error: `Page not found: ${externalId}` };
  }
  const pageId = searchData.results[0]!.id;

  const archiveUrl = notionUrl(`pages/${encodeURIComponent(pageId)}`);
  const archiveRes = await fetchWithTimeout(archiveUrl, adapterBaseUrls().notion, token, {
    method: "PATCH",
    headers: {
      "Notion-Version": "2022-06-28",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ archived: true }),
  });
  if (!archiveRes.ok) {
    return { ok: false, error: `Notion archive error: ${archiveRes.status}` };
  }
  return { ok: true, value: true };
}

// ─── Operator URL ───

/**
 * One request to an operator-named URL, under the shared egress rules.
 *
 * `pullUrl`/`pushUrl`/`deleteUrl` used raw `fetch`, so a `url` adapter saved in
 * a shared vault could dial plain http, loopback, LAN or metadata addresses on
 * the sync that runs at vault open, and could buffer an unbounded reply.
 */
async function fetchUrlAdapter(
  url: string,
  init: { method?: "GET" | "PUT" | "DELETE"; body?: string } = {},
): Promise<{ ok: true; status: number; body: string } | { ok: false; error: string }> {
  try {
    const res = await fetchPublicText(url, {
      method: init.method ?? "GET",
      ...(init.body === undefined ? {} : { body: init.body }),
      headers: init.body === undefined ? undefined : { "content-type": "application/json" },
      timeoutMs: FETCH_TIMEOUT_MS,
      maxBytes: ADAPTER_MAX_RESPONSE_BYTES,
      allowPrivateNetwork: adapterEgressAllowPrivateNetwork(),
    });
    if (res.truncated) {
      return { ok: false, error: `URL adapter response is larger than ${ADAPTER_MAX_RESPONSE_BYTES} bytes` };
    }
    return { ok: true, status: res.status, body: res.body };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

async function pullUrl(url: string): Promise<Result<RemotePull>> {
  const res = await fetchUrlAdapter(url);
  if (!res.ok) {
    return { ok: false, error: `URL fetch error: ${res.error}` };
  }
  if (res.status < 200 || res.status >= 300) {
    return { ok: false, error: `URL fetch error: ${res.status}` };
  }
  let data: unknown;
  try {
    data = JSON.parse(res.body);
  } catch {
    return { ok: false, error: "URL fetch error: response was not JSON" };
  }

  // Handle JSON array of objects → columns from keys
  if (Array.isArray(data)) {
    if (data.length === 0) {
      return { ok: true, value: { columns: [], rows: [] } };
    }
    const obj = data[0] as Record<string, unknown>;
    const columns = Object.keys(obj);
    const rows = data.map((item, idx) => {
      const cells: Record<string, string> = {};
      for (const col of columns) {
        cells[col] = String((item as Record<string, unknown>)[col] ?? "");
      }
      return {
        externalId: cells["external_id"] || `row:${idx + 1}`,
        cells,
      };
    });
    return { ok: true, value: { columns, rows } };
  }

  // Handle object with columns and rows
  if (typeof data === "object" && data !== null) {
    const obj = data as Record<string, unknown>;
    if (Array.isArray(obj.columns) && Array.isArray(obj.rows)) {
      const columns = obj.columns.map(String);
      const rows = (obj.rows as Array<Record<string, unknown>>).map((row, idx) => {
        const cells: Record<string, string> = {};
        for (const col of columns) {
          cells[col] = String(row[col] ?? "");
        }
        return {
          externalId: cells["external_id"] || `row:${idx + 1}`,
          cells,
        };
      });
      const fx = obj.fx as { usdZarRate?: unknown; asOf?: unknown } | undefined;
      // Only a positive finite rate and a plain YYYY-MM-DD date leave here;
      // the sync applies them only to the finance domain, checked there again.
      const rate =
        fx &&
        typeof fx.usdZarRate === "number" &&
        Number.isFinite(fx.usdZarRate) &&
        fx.usdZarRate > 0 &&
        typeof fx.asOf === "string" &&
        /^\d{4}-\d{2}-\d{2}$/.test(fx.asOf)
          ? { usdZarRate: fx.usdZarRate, asOf: fx.asOf }
          : null;
      return {
        ok: true,
        value: {
          columns,
          rows,
          fx: rate,
        },
      };
    }
  }

  return { ok: false, error: "Unmapped URL shape" };
}

async function pushUrl(
  url: string,
  externalId: string,
  cells: Record<string, string>,
): Promise<Result<true>> {
  const res = await fetchUrlAdapter(url, {
    method: "PUT",
    body: JSON.stringify({ externalId, cells }),
  });
  if (!res.ok) {
    return { ok: false, error: `URL PUT error: ${res.error}` };
  }
  if (res.status < 200 || res.status >= 300) {
    return { ok: false, error: `URL PUT error: ${res.status}` };
  }
  return { ok: true, value: true };
}

async function deleteUrl(url: string, externalId: string): Promise<Result<true>> {
  const res = await fetchUrlAdapter(url, {
    method: "DELETE",
    body: JSON.stringify({ externalId }),
  });
  if (!res.ok) {
    return { ok: false, error: `URL DELETE error: ${res.error}` };
  }
  if (res.status < 200 || res.status >= 300) {
    return { ok: false, error: `URL DELETE error: ${res.status}` };
  }
  return { ok: true, value: true };
}
