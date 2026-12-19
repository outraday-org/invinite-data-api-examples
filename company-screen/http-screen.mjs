/**
 * Plain HTTP (fetch) Company Screen example.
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

export async function runHttpScreenExample(baseUrl, { apiKey, maxPages = MAX_PAGES } = {}) {
  const groupedBody = loadFixture("grouped-where.json");
  const flatBody = loadFixture("flat-and.json");
  const invalidMixedBody = loadFixture("invalid-mixed.json");
  const invalidDepthBody = loadFixture("invalid-depth.json");

  // 1. Canonical grouped `where` across up to maxPages, stopping at the terminal page.
  const groupedPages = [];
  let cursor;
  for (let page = 0; page < maxPages; page++) {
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

  // 3. Invalid fixtures: mixed filters + where, and depth-4 where (HTTP 400, 0 credits).
  const invalidMixed = await postScreen(baseUrl, invalidMixedBody, { limit: 2, apiKey });
  assert.equal(invalidMixed.status, 400);
  assert.equal(invalidMixed.payload.code, "invalid_parameter");
  assert.equal(invalidMixed.creditsCharged, "0");

  const invalidDepth = await postScreen(baseUrl, invalidDepthBody, { limit: 2, apiKey });
  assert.equal(invalidDepth.status, 400);
  assert.equal(invalidDepth.payload.code, "invalid_parameter");
  assert.equal(invalidDepth.creditsCharged, "0");

  return {
    groupedPageCount: groupedPages.length,
    groupedTickers: groupedPages.flatMap((page) => page.data.map((row) => row.company.ticker)),
    terminalHasMore: groupedPages.at(-1)?.has_more ?? null,
    flatTickers: flatRes.payload.data.map((row) => row.company.ticker),
    invalidMixedCode: invalidMixed.payload.code,
    invalidDepthCode: invalidDepth.payload.code,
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
    const summary = await runHttpScreenExample(baseUrl, { apiKey, maxPages: MAX_PAGES });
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
