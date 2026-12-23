/**
 * TypeScript SDK (`@invinite-org/data-api-client`) Company Screen & Matrix example.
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
  type InviniteApiError,
  MetricsApi,
  ResponseError,
  ScreenApi,
  type ScreenCompaniesOperationRequest,
  ScreenCompaniesRequestFromJSON,
  paginate,
  toApiError,
} from "@invinite-org/data-api-client";
import { startStubServer } from "./stub-server.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const MAX_PAGES = 2;

function loadFixture(name: string): Record<string, unknown> {
  return JSON.parse(readFileSync(resolve(HERE, "fixtures", name), "utf8")) as Record<string, unknown>;
}

/** What a refusal says to do: the code, the kind of next step, and where in the request the problem is. */
interface Refusal {
  code: string;
  action: string;
  retryable: boolean;
  paths: (string | undefined)[];
}

const refusalOf = ({ code, action, retryable, errors }: InviniteApiError): Refusal => ({
  code,
  action,
  retryable,
  paths: (errors ?? []).map((issue) => issue.path),
});

export interface TsScreenSummary {
  groupedPageCount: number;
  groupedTickers: string[];
  terminalHasMore: boolean | null;
  flatTickers: string[];
  firstRowValueFlags: Record<string, string[]> | null;
  mixedAndTickers: string[];
  mixedOrPageCount: number;
  mixedOrTickers: string[];
  mixedOrTerminalHasMore: boolean | null;
  row02QuarterEnd: string | null | undefined;
  row02HasQuarterlyRevenue: boolean | null;
  row03Margin: number | null;
  cursorPinChangeCode: string | null;
  matrixTickers: string[];
  invalidDepthRejectedLocally: boolean;
  invalidDepthHttpCode: string;
  invalidMixedHttpCode: string;
  invalidDuplicateHttpCode: string;
  invalidPinHttpCode: string;
  refusals: Record<string, Refusal | null>;
}

async function expectScreenHttp400(
  run: () => Promise<unknown>,
  expectedCode: string,
  label: string,
): Promise<Refusal> {
  try {
    await run();
    assert.fail(`Expected ${label} to fail with HTTP 400 ${expectedCode}`);
  } catch (error) {
    assert.ok(error instanceof ResponseError, `Expected ResponseError for ${label}`);
    assert.equal(error.response.status, 400);
    assert.ok([null, "0"].includes(error.response.headers.get("x-credits-charged")), "a refused request is never charged");
    const problem = await toApiError(error);
    assert.ok(problem, `Expected a problem answer for ${label}`);
    assert.equal(problem.code, expectedCode);
    return refusalOf(problem);
  }
}

export async function runTsScreenExample(
  baseUrl: string,
  options: { apiKey?: string; maxPages?: number; matrixCompanies?: string } = {},
): Promise<TsScreenSummary> {
  const maxPages = options.maxPages ?? MAX_PAGES;
  const matrixCompanies = options.matrixCompanies ?? "SYN1,SYN2,SYN3,SYN4";
  const groupedBody = loadFixture("grouped-where.json");
  const flatBody = loadFixture("flat-and.json");
  const mixedAndBody = loadFixture("mixed-and.json");
  const mixedOrBody = loadFixture("mixed-or.json");
  const invalidMixedBody = loadFixture("invalid-mixed.json");
  const invalidDepthBody = loadFixture("invalid-depth.json");
  const invalidDuplicateBody = loadFixture("invalid-duplicate-effective.json");
  const invalidPinBody = loadFixture("invalid-unrecognized-pin.json");

  const config = new Configuration({
    basePath: baseUrl,
    accessToken: options.apiKey ?? "invd_local_stub",
  });
  const screen = new ScreenApi(config);
  const metrics = new MetricsApi(config);

  // 1. Canonical grouped `where` across 2 pages (same body, limit + cursor in query).
  const groupedRequest = ScreenCompaniesRequestFromJSON(groupedBody);
  const groupedParams: ScreenCompaniesOperationRequest = { screenCompaniesRequest: groupedRequest, limit: 2 };
  const groupedPages = [];
  for await (const page of paginate(
    screen.screenCompanies.bind(screen),
    groupedParams,
    { maxPages },
  )) {
    groupedPages.push(page);
  }

  // 2. Separately labeled flat-AND comparison.
  const flatRequest = ScreenCompaniesRequestFromJSON(flatBody);
  const flatPage = await screen.screenCompanies({ screenCompaniesRequest: flatRequest, limit: 2 });

  // 3. Mixed-period AND screen (single page: company 01 only).
  const mixedAndRequest = ScreenCompaniesRequestFromJSON(mixedAndBody);
  const mixedAndPage = await screen.screenCompanies({ screenCompaniesRequest: mixedAndRequest, limit: 2 });

  // 4. Mixed-period OR screen (two pages with identical POST body: 01, 02 then 03).
  const mixedOrRequest = ScreenCompaniesRequestFromJSON(mixedOrBody);
  const mixedOrParams: ScreenCompaniesOperationRequest = { screenCompaniesRequest: mixedOrRequest, limit: 2 };
  const mixedOrPages = [];
  for await (const page of paginate(
    screen.screenCompanies.bind(screen),
    mixedOrParams,
    { maxPages },
  )) {
    mixedOrPages.push(page);
  }

  // 5. Reusing the OR page-2 cursor after changing a pin must fail with HTTP 400 cursor_mismatch (0 credits).
  let cursorPinChange: Refusal | null = null;
  const page1Cursor = mixedOrPages[0]?.next_cursor;
  if (typeof page1Cursor === "string") {
    const mutatedOrBody = structuredClone(mixedOrBody);
    mutatedOrBody.sort = { field: "is_total_revenue", basis: "ttm", direction: "desc" };
    cursorPinChange = await expectScreenHttp400(
      () =>
        screen.screenCompanies({
          screenCompaniesRequest: ScreenCompaniesRequestFromJSON(mutatedOrBody),
          limit: 2,
          cursor: page1Cursor,
        }),
      "cursor_mismatch",
      "cursor reuse after pin change",
    );
  }

  // 6. Mixed-period GET /v1/metrics/matrix comparison via MetricsApi.
  const matrixPage = await metrics.listMetricsMatrix({
    company: matrixCompanies,
    basis: "ttm",
    metrics: "is_total_revenue@annual,is_total_revenue@quarterly,is_total_revenue",
  });

  // 7. Invalid depth-4: SDK rejects locally (never silently drops). Exercise HTTP 400 separately.
  let invalidDepthRejectedLocally = false;
  try {
    ScreenCompaniesRequestFromJSON(invalidDepthBody);
  } catch {
    invalidDepthRejectedLocally = true;
  }
  assert.equal(invalidDepthRejectedLocally, true, "TS SDK must reject depth-4 where locally");

  async function invalidScreenRefusal(invalidBody: Record<string, unknown>): Promise<Refusal> {
    const response = await fetch(new URL("/v1/screen?limit=2", baseUrl), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${options.apiKey ?? "invd_local_stub"}`,
      },
      body: JSON.stringify(invalidBody),
    });
    assert.equal(response.status, 400);
    assert.ok([null, "0"].includes(response.headers.get("x-credits-charged")), "a refused request is never charged");
    const problem = await toApiError(new ResponseError(response));
    assert.equal(problem?.code, "invalid_parameter");
    return refusalOf(problem);
  }
  const invalidDepth = await invalidScreenRefusal(invalidDepthBody);

  // 8. Invalid mixed (filters + where): forwarded on wire without dropping either key -> HTTP 400.
  const invalidMixed = await expectScreenHttp400(
    () =>
      screen.screenCompanies({
        screenCompaniesRequest: ScreenCompaniesRequestFromJSON(invalidMixedBody),
        limit: 2,
      }),
    "invalid_parameter",
    "mixed filters + where",
  );

  // 9. Effective duplicate projection on mixed request -> HTTP 400 invalid_parameter (0 credits).
  const invalidDuplicate = await expectScreenHttp400(
    () =>
      screen.screenCompanies({
        screenCompaniesRequest: ScreenCompaniesRequestFromJSON(invalidDuplicateBody),
        limit: 2,
      }),
    "invalid_parameter",
    "effective duplicate projection",
  );

  // 10. Exercise the HTTP refusal directly: a strict SDK rejects this pin before dispatch.
  const invalidPin = await invalidScreenRefusal(invalidPinBody);

  for (const page of [...groupedPages, mixedAndPage, ...mixedOrPages]) {
    for (const row of page.data) {
      assert.ok(row.exchange && row.exchange.length > 0, "Screen rows must carry a listed exchange");
      assert.ok(row.company.ticker && row.company.ticker.length > 0, "Screen rows must carry a listed ticker");
    }
  }

  const orRows = mixedOrPages.flatMap((page) => page.data);
  const row02 = orRows.find((row) => row.company.ticker === "SYN2");
  const quarterEnd = row02?.period_ends?.quarterly;
  const row03 = orRows.find((row) => row.company.ticker === "SYN3");

  return {
    groupedPageCount: groupedPages.length,
    groupedTickers: groupedPages.flatMap((page) => page.data.map((row) => row.company.ticker ?? row.company.cik)),
    terminalHasMore: groupedPages.at(-1)?.has_more ?? null,
    flatTickers: flatPage.data.map((row) => row.company.ticker ?? row.company.cik),
    firstRowValueFlags: groupedPages[0]?.data[0]?.value_flags ?? null,
    mixedAndTickers: mixedAndPage.data.map((row) => row.company.ticker ?? row.company.cik),
    mixedOrPageCount: mixedOrPages.length,
    mixedOrTickers: orRows.map((row) => row.company.ticker ?? row.company.cik),
    mixedOrTerminalHasMore: mixedOrPages.at(-1)?.has_more ?? null,
    row02QuarterEnd: quarterEnd == null ? quarterEnd : quarterEnd.toISOString().slice(0, 10),
    row02HasQuarterlyRevenue: row02 ? Object.hasOwn(row02.values, "is_total_revenue@quarterly") : null,
    row03Margin: row03?.values.ratio_net_margin_pct ?? null,
    cursorPinChangeCode: cursorPinChange?.code ?? null,
    matrixTickers: matrixPage.data.map((row) => row.company.ticker ?? row.company.cik),
    invalidDepthRejectedLocally,
    invalidDepthHttpCode: invalidDepth.code,
    invalidMixedHttpCode: invalidMixed.code,
    invalidDuplicateHttpCode: invalidDuplicate.code,
    invalidPinHttpCode: invalidPin.code,
    refusals: { cursorPinChange, invalidDepth, invalidMixed, invalidDuplicate, invalidPin },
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
    const summary = await runTsScreenExample(baseUrl, {
      apiKey,
      maxPages: MAX_PAGES,
      matrixCompanies: "AAPL,MSFT",
    });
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
