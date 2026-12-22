/**
 * TypeScript SDK (`@invinite-org/data-api-client`) Company Screen example.
 *
 * Runs against the local offline stub by default (no API key, no production fallback).
 * Pass --live with INVINITE_DATA_API_KEY only when explicitly authorized; live runs are
 * capped at MAX_PAGES = 2.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  Configuration,
  ResponseError,
  ScreenApi,
  ScreenCompaniesRequestFromJSON,
  paginate,
} from "@invinite-org/data-api-client";
import { startStubServer } from "./stub-server.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const MAX_PAGES = 2;

function loadFixture(name: string): Record<string, unknown> {
  return JSON.parse(readFileSync(resolve(HERE, "fixtures", name), "utf8")) as Record<string, unknown>;
}

export interface TsScreenSummary {
  groupedPageCount: number;
  groupedTickers: string[];
  terminalHasMore: boolean | null;
  flatTickers: string[];
  firstRowValueFlags: Record<string, string[]> | null;
  invalidDepthRejectedLocally: boolean;
  invalidDepthHttpCode: string;
  invalidMixedHttpCode: string;
}

export async function runTsScreenExample(
  baseUrl: string,
  options: { apiKey?: string; maxPages?: number } = {},
): Promise<TsScreenSummary> {
  const maxPages = options.maxPages ?? MAX_PAGES;
  const groupedBody = loadFixture("grouped-where.json");
  const flatBody = loadFixture("flat-and.json");
  const invalidMixedBody = loadFixture("invalid-mixed.json");
  const invalidDepthBody = loadFixture("invalid-depth.json");

  const config = new Configuration({
    basePath: baseUrl,
    accessToken: options.apiKey ?? "invd_local_stub",
  });
  const screen = new ScreenApi(config);

  // 1. Canonical grouped `where` across 2 pages (same body, limit + cursor in query).
  const groupedRequest = ScreenCompaniesRequestFromJSON(groupedBody);
  const groupedPages = [];
  for await (const page of paginate(
    screen.screenCompanies.bind(screen),
    { screenCompaniesRequest: groupedRequest, limit: 2 },
    { maxPages },
  )) {
    groupedPages.push(page);
  }

  // 2. Separately labeled flat-AND comparison.
  const flatRequest = ScreenCompaniesRequestFromJSON(flatBody);
  const flatPage = await screen.screenCompanies({ screenCompaniesRequest: flatRequest, limit: 2 });

  // 3. Invalid depth-4: SDK rejects locally (never silently drops). Exercise HTTP 400 separately.
  let invalidDepthRejectedLocally = false;
  try {
    ScreenCompaniesRequestFromJSON(invalidDepthBody);
  } catch {
    invalidDepthRejectedLocally = true;
  }
  assert.equal(invalidDepthRejectedLocally, true, "TS SDK must reject depth-4 where locally");

  const httpDepthRes = await fetch(new URL("/v1/screen?limit=2", baseUrl), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${options.apiKey ?? "invd_local_stub"}`,
    },
    body: JSON.stringify(invalidDepthBody),
  });
  assert.equal(httpDepthRes.status, 400);
  assert.equal(httpDepthRes.headers.get("x-credits-charged"), "0");
  const httpDepthProblem = (await httpDepthRes.json()) as { code?: string };
  assert.equal(httpDepthProblem.code, "invalid_parameter");

  // 4. Invalid mixed (filters + where): forwarded on wire without dropping either key -> HTTP 400.
  let invalidMixedHttpCode = "";
  try {
    await screen.screenCompanies({
      screenCompaniesRequest: ScreenCompaniesRequestFromJSON(invalidMixedBody),
      limit: 2,
    });
    assert.fail("Expected mixed filters + where to fail with HTTP 400");
  } catch (error) {
    assert.ok(error instanceof ResponseError, "Expected ResponseError for mixed filters + where");
    assert.equal(error.response.status, 400);
    assert.equal(error.response.headers.get("x-credits-charged"), "0");
    const problem = (await error.response.json()) as { code?: string };
    invalidMixedHttpCode = problem.code ?? "";
    assert.equal(invalidMixedHttpCode, "invalid_parameter");
  }

  for (const page of groupedPages) {
    for (const row of page.data) {
      assert.ok(row.exchange && row.exchange.length > 0, "Screen rows must carry a listed exchange");
      assert.ok(row.company.ticker && row.company.ticker.length > 0, "Screen rows must carry a listed ticker");
    }
  }

  return {
    groupedPageCount: groupedPages.length,
    groupedTickers: groupedPages.flatMap((page) => page.data.map((row) => row.company.ticker ?? row.company.cik)),
    terminalHasMore: groupedPages.at(-1)?.has_more ?? null,
    flatTickers: flatPage.data.map((row) => row.company.ticker ?? row.company.cik),
    firstRowValueFlags: groupedPages[0]?.data[0]?.value_flags ?? null,
    invalidDepthRejectedLocally,
    invalidDepthHttpCode: httpDepthProblem.code,
    invalidMixedHttpCode,
  };
}

const entry = process.argv[1];
const isEntrypoint = entry !== undefined && import.meta.url === pathToFileURL(entry).href;
if (isEntrypoint) {
  const isLive = process.argv.includes("--live");
  if (isLive) {
    const apiKey = process.env.INVINITE_DATA_API_KEY;
    const baseUrl = process.env.INVINITE_DATA_API_BASE_URL ?? "https://api.data.invinite.com";
    if (!apiKey) {
      console.error("Error: --live requires INVINITE_DATA_API_KEY (no key fallback).");
      process.exit(1);
    }
    const summary = await runTsScreenExample(baseUrl, { apiKey, maxPages: MAX_PAGES });
    console.log(JSON.stringify({ mode: "live", ...summary }, null, 2));
  } else {
    const stub = await startStubServer();
    try {
      const summary = await runTsScreenExample(stub.baseUrl);
      console.log(JSON.stringify({ mode: "stub", ...summary }, null, 2));
    } finally {
      await stub.close();
    }
  }
}
