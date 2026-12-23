/**
 * Plain HTTP (fetch) Company Screen & Matrix example.
 *
 * Runs against the local offline stub by default (no API key, no production fallback).
 * Pass --live with INVINITE_DATA_API_KEY only when explicitly authorized; live runs are
 * capped at MAX_PAGES = 2.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { startStubServer } from "./stub-server.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const MAX_PAGES = 2;

/** A refused request costs nothing: production sends no credits header on it, the stub sends 0. */
const assertNotCharged = (header) => assert.ok(header === null || header === "0", `refused request charged ${header}`);

/** What a refusal says to do: the code, the kind of next step, and where in the request the problem is. */
const refusalOf = ({ code, action, retryable, errors }) => ({ code, action, retryable, paths: errors.map((issue) => issue.path) });

export function loadFixture(name) {
  return JSON.parse(readFileSync(resolve(HERE, "fixtures", name), "utf8"));
}

async function postScreen(baseUrl, body, { limit = 2, cursor, apiKey } = {}) {
  const url = new URL("/v1/screen", baseUrl);
  url.searchParams.set("limit", String(limit));
  if (cursor) {
    url.searchParams.set("cursor", cursor);
  }
  const headers = { "Content-Type": "application/json" };
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }
  const response = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  const payload = await response.json();
  return {
    status: response.status,
    creditsCharged: response.headers.get("x-credits-charged"),
    payload,
  };
}

async function getMatrix(baseUrl, { company, basis, metrics, apiKey }) {
  const url = new URL("/v1/metrics/matrix", baseUrl);
  url.searchParams.set("company", company);
  url.searchParams.set("basis", basis);
  url.searchParams.set("metrics", metrics);
  const headers = {};
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }
  const response = await fetch(url, { method: "GET", headers });
  const payload = await response.json();
  return {
    status: response.status,
    creditsCharged: response.headers.get("x-credits-charged"),
    payload,
  };
}

export async function runHttpScreenExample(
  baseUrl,
  { apiKey, maxPages = MAX_PAGES, matrixCompanies = "SYN1,SYN2,SYN3,SYN4" } = {},
) {
  const groupedBody = loadFixture("grouped-where.json");
  const flatBody = loadFixture("flat-and.json");
  const mixedAndBody = loadFixture("mixed-and.json");
  const mixedOrBody = loadFixture("mixed-or.json");
  const invalidMixedBody = loadFixture("invalid-mixed.json");
  const invalidDepthBody = loadFixture("invalid-depth.json");
  const invalidDuplicateBody = loadFixture("invalid-duplicate-effective.json");
  const invalidPinBody = loadFixture("invalid-unrecognized-pin.json");

  // 1. Canonical grouped `where` across up to maxPages, stopping at the terminal page.
  const groupedPages = [];
  let cursor;
  for (let page = 0; page < maxPages; page += 1) {
    const res = await postScreen(baseUrl, groupedBody, { limit: 2, cursor, apiKey });
    assert.equal(res.status, 200, `grouped page ${page + 1} failed: ${JSON.stringify(res.payload)}`);
    groupedPages.push(res.payload);
    if (!res.payload.has_more || !res.payload.next_cursor) {
      break;
    }
    cursor = res.payload.next_cursor;
  }

  // 2. Separately labeled flat-AND comparison.
  const flatRes = await postScreen(baseUrl, flatBody, { limit: 2, apiKey });
  assert.equal(flatRes.status, 200, `flat-AND failed: ${JSON.stringify(flatRes.payload)}`);

  // 3. Mixed-period AND screen (single page: company 01 only, three distinct revenue values).
  const mixedAndRes = await postScreen(baseUrl, mixedAndBody, { limit: 2, apiKey });
  assert.equal(mixedAndRes.status, 200, `mixed-AND failed: ${JSON.stringify(mixedAndRes.payload)}`);

  // 4. Mixed-period OR screen (two pages with identical POST body: 01, 02 then 03).
  const mixedOrPages = [];
  let mixedCursor;
  for (let page = 0; page < maxPages; page += 1) {
    const res = await postScreen(baseUrl, mixedOrBody, { limit: 2, cursor: mixedCursor, apiKey });
    assert.equal(res.status, 200, `mixed-OR page ${page + 1} failed: ${JSON.stringify(res.payload)}`);
    mixedOrPages.push(res.payload);
    if (!res.payload.has_more || !res.payload.next_cursor) {
      break;
    }
    mixedCursor = res.payload.next_cursor;
  }

  // 5. Reusing the OR page-2 cursor after changing a pin must fail with 400 cursor_mismatch (0 credits).
  let cursorPinChange = null;
  const page1Cursor = mixedOrPages[0]?.next_cursor;
  if (typeof page1Cursor === "string") {
    const mutatedOrBody = structuredClone(mixedOrBody);
    mutatedOrBody.sort = { field: "is_total_revenue", basis: "ttm", direction: "desc" };
    const mismatch = await postScreen(baseUrl, mutatedOrBody, { limit: 2, cursor: page1Cursor, apiKey });
    assert.equal(mismatch.status, 400);
    assert.equal(mismatch.payload.code, "cursor_mismatch");
    assertNotCharged(mismatch.creditsCharged);
    cursorPinChange = refusalOf(mismatch.payload);
  }

  // 6. Mixed-period GET /v1/metrics/matrix comparison (one metric on two pinned periods and the default).
  const matrixRes = await getMatrix(baseUrl, {
    company: matrixCompanies,
    basis: "ttm",
    metrics: "is_total_revenue@annual,is_total_revenue@quarterly,is_total_revenue",
    apiKey,
  });
  assert.equal(matrixRes.status, 200, `matrix failed: ${JSON.stringify(matrixRes.payload)}`);

  // 7. Invalid fixtures: mixed filters + where, depth-4 where, effective duplicate, unrecognized pin (HTTP 400, 0 credits).
  const invalidMixed = await postScreen(baseUrl, invalidMixedBody, { limit: 2, apiKey });
  assert.equal(invalidMixed.status, 400);
  assert.equal(invalidMixed.payload.code, "invalid_parameter");
  assertNotCharged(invalidMixed.creditsCharged);

  const invalidDepth = await postScreen(baseUrl, invalidDepthBody, { limit: 2, apiKey });
  assert.equal(invalidDepth.status, 400);
  assert.equal(invalidDepth.payload.code, "invalid_parameter");
  assertNotCharged(invalidDepth.creditsCharged);

  const invalidDuplicate = await postScreen(baseUrl, invalidDuplicateBody, { limit: 2, apiKey });
  assert.equal(invalidDuplicate.status, 400);
  assert.equal(invalidDuplicate.payload.code, "invalid_parameter");
  assertNotCharged(invalidDuplicate.creditsCharged);

  const invalidPin = await postScreen(baseUrl, invalidPinBody, { limit: 2, apiKey });
  assert.equal(invalidPin.status, 400);
  assert.equal(invalidPin.payload.code, "invalid_parameter");
  assertNotCharged(invalidPin.creditsCharged);

  const orRows = mixedOrPages.flatMap((page) => page.data);
  const row02 = orRows.find((row) => row.company.ticker === "SYN2");
  const row03 = orRows.find((row) => row.company.ticker === "SYN3");

  return {
    groupedPageCount: groupedPages.length,
    groupedTickers: groupedPages.flatMap((page) => page.data.map((row) => row.company.ticker)),
    terminalHasMore: groupedPages.at(-1)?.has_more ?? null,
    flatTickers: flatRes.payload.data.map((row) => row.company.ticker),
    mixedAndTickers: mixedAndRes.payload.data.map((row) => row.company.ticker),
    mixedOrPageCount: mixedOrPages.length,
    mixedOrTickers: orRows.map((row) => row.company.ticker),
    mixedOrTerminalHasMore: mixedOrPages.at(-1)?.has_more ?? null,
    row02QuarterEnd: row02?.period_ends?.quarterly,
    row02HasQuarterlyRevenue: row02 ? Object.hasOwn(row02.values, "is_total_revenue@quarterly") : null,
    row03Margin: row03?.values?.ratio_net_margin_pct ?? null,
    cursorPinChangeCode: cursorPinChange?.code ?? null,
    matrixTickers: matrixRes.payload.data.map((row) => row.company.ticker),
    invalidMixedCode: invalidMixed.payload.code,
    invalidDepthCode: invalidDepth.payload.code,
    invalidDuplicateCode: invalidDuplicate.payload.code,
    invalidPinCode: invalidPin.payload.code,
    refusals: {
      cursorPinChange,
      invalidDepth: refusalOf(invalidDepth.payload),
      invalidMixed: refusalOf(invalidMixed.payload),
      invalidDuplicate: refusalOf(invalidDuplicate.payload),
      invalidPin: refusalOf(invalidPin.payload),
    },
  };
}

const isEntrypoint = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isEntrypoint) {
  const isLive = process.argv.includes("--live");
  if (isLive) {
    const apiKey = process.env.INVINITE_DATA_API_KEY;
    const baseUrl = process.env.INVINITE_DATA_API_BASE_URL ?? "https://api.data.invinite.com";
    if (!apiKey) {
      console.error("Error: --live requires INVINITE_DATA_API_KEY (no key fallback).");
      process.exit(1);
    }
    const summary = await runHttpScreenExample(baseUrl, {
      apiKey,
      maxPages: MAX_PAGES,
      matrixCompanies: "AAPL,MSFT",
    });
    console.log(JSON.stringify({ mode: "live", ...summary }, null, 2));
  } else {
    const stub = await startStubServer();
    try {
      const summary = await runHttpScreenExample(stub.baseUrl);
      console.log(JSON.stringify({ mode: "stub", ...summary }, null, 2));
    } finally {
      await stub.close();
    }
  }
}
