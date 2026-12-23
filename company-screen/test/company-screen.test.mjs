import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  Configuration,
  MetricsApi,
  ScreenApi,
  ScreenCompaniesRequestFromJSON,
  toApiError,
} from "@invinite-org/data-api-client";
import { loadFixture, runHttpScreenExample } from "../http-screen.mjs";
import { startStubServer } from "../stub-server.mjs";
import { runTsScreenExample } from "../ts-screen.ts";

function assertMixedOverridesPreserved(body, rootKey) {
  assert.equal(body.basis, "ttm");
  const leaves = body.where[rootKey];
  assert.equal(leaves[0].basis, "annual", "leaf 0 must retain annual pin");
  assert.equal(leaves[1].field, "growth_total_revenue:yoy");
  assert.equal(leaves[1].basis, "quarterly", "leaf 1 must retain quarterly pin");
  assert.equal("basis" in leaves[2], false, "leaf 2 must inherit default basis without injecting a pin");
  assert.deepEqual(body.columns[0], { field: "is_total_revenue", basis: "annual" });
  assert.deepEqual(body.columns[1], { field: "is_total_revenue", basis: "quarterly" });
  assert.equal(body.columns[2], "is_total_revenue");
  assert.deepEqual(body.sort, { field: "is_total_revenue", basis: "annual", direction: "desc" });
}

describe("company-screen offline stub checks (HTTP + TypeScript SDK)", () => {
  it("evaluates pins before paging and preserves concurrent cursor bindings", async () => {
    const stub = await startStubServer();
    try {
      const body = loadFixture("mixed-or.json");
      async function page(request, cursor) {
        const url = new URL("/v1/screen?limit=1", stub.baseUrl);
        if (cursor) url.searchParams.set("cursor", cursor);
        const response = await fetch(url, { method: "POST", body: JSON.stringify(request) });
        const result = await response.json();
        if (!response.ok) throw new Error(result.detail);
        return result;
      }
      const first = await page(body);
      assert.equal(first.data.length, 1);
      assert.equal(first.data[0].company.ticker, "SYN1");
      const changed = structuredClone(body);
      changed.sort.basis = "quarterly";
      const other = await page(changed);
      assert.equal(other.data[0].company.ticker, "SYN3");
      assert.notEqual(first.next_cursor, other.next_cursor);
      await assert.rejects(page(changed, first.next_cursor), /cursor/i);
      assert.equal((await page(body, first.next_cursor)).data[0].company.ticker, "SYN2");
      const second = await page(changed, other.next_cursor);
      assert.equal(second.data[0].company.ticker, "SYN1");
      const last = await page(changed, second.next_cursor);
      assert.equal(last.data[0].company.ticker, "SYN2");
      assert.equal(last.has_more, false);

      changed.where.or = [changed.where.or[1]];
      changed.where.or[0].value = 25;
      assert.equal((await page(changed)).data[0].company.ticker, "SYN3");
      delete changed.where.or[0].basis;
      assert.deepEqual((await page(changed)).data, []);
    } finally {
      await stub.close();
    }
  });

  it("runs HTTP grouped, flat-AND, mixed-AND, paged mixed-OR, Matrix GET, and invalid fixtures with exact wire bodies", async () => {
    const stub = await startStubServer();
    try {
      const summary = await runHttpScreenExample(stub.baseUrl);
      assert.equal(summary.groupedPageCount, 2);
      assert.deepEqual(summary.groupedTickers, ["AAPL", "MSFT", "NVDA"]);
      assert.equal(summary.terminalHasMore, false);
      assert.deepEqual(summary.flatTickers, ["AAPL", "MSFT"]);
      assert.deepEqual(summary.mixedAndTickers, ["SYN1"]);
      assert.equal(summary.mixedOrPageCount, 2);
      assert.deepEqual(summary.mixedOrTickers, ["SYN1", "SYN2", "SYN3"]);
      assert.equal(summary.mixedOrTerminalHasMore, false);
      assert.equal(summary.row02QuarterEnd, null);
      assert.equal(summary.row02HasQuarterlyRevenue, false);
      assert.equal(summary.row03Margin, 0);
      assert.equal(summary.cursorPinChangeCode, "cursor_mismatch");
      assert.deepEqual(summary.matrixTickers, ["SYN1", "SYN2", "SYN3", "SYN4"]);
      assert.equal(summary.invalidMixedCode, "invalid_parameter");
      assert.equal(summary.invalidDepthCode, "invalid_parameter");
      assert.equal(summary.invalidDuplicateCode, "invalid_parameter");
      assert.equal(summary.invalidPinCode, "invalid_parameter");
      assert.deepEqual(summary.refusals, loadFixture("refusals.expected.json").refusals);

      const groupedFixture = loadFixture("grouped-where.json");
      const flatFixture = loadFixture("flat-and.json");
      const mixedAndFixture = loadFixture("mixed-and.json");
      const mixedOrFixture = loadFixture("mixed-or.json");
      const invalidMixedFixture = loadFixture("invalid-mixed.json");
      const invalidDepthFixture = loadFixture("invalid-depth.json");
      const invalidDuplicateFixture = loadFixture("invalid-duplicate-effective.json");
      const invalidPinFixture = loadFixture("invalid-unrecognized-pin.json");

      assert.equal(stub.captured.length, 12);
      const [
        page1,
        page2,
        flat,
        mixedAnd,
        mixedOr1,
        mixedOr2,
        pinMismatch,
        matrixGet,
        invalidMixed,
        invalidDepth,
        invalidDuplicate,
        invalidPin,
      ] = stub.captured;

      assert.deepEqual(page1.query, { limit: "2" });
      assert.deepEqual(page1.body, groupedFixture);
      assert.deepEqual(page2.query, { limit: "2", cursor: "stub_screen_page_2" });
      assert.deepEqual(page2.body, groupedFixture);
      assert.deepEqual(flat.query, { limit: "2" });
      assert.deepEqual(flat.body, flatFixture);

      assert.deepEqual(mixedAnd.query, { limit: "2" });
      assert.deepEqual(mixedAnd.body, mixedAndFixture);
      assertMixedOverridesPreserved(mixedAnd.body, "and");

      assert.deepEqual(mixedOr1.query, { limit: "2" });
      assert.deepEqual(mixedOr1.body, mixedOrFixture);
      assertMixedOverridesPreserved(mixedOr1.body, "or");
      assert.deepEqual(mixedOr2.query, { limit: "2", cursor: "stub_mixed_or_page_2" });
      assert.deepEqual(mixedOr2.body, mixedOrFixture);

      assert.equal(pinMismatch.query.cursor, "stub_mixed_or_page_2");
      assert.deepEqual(pinMismatch.body.sort, { field: "is_total_revenue", basis: "ttm", direction: "desc" });

      assert.equal(matrixGet.method, "GET");
      assert.equal(matrixGet.pathname, "/v1/metrics/matrix");
      assert.deepEqual(matrixGet.query, {
        company: "SYN1,SYN2,SYN3,SYN4",
        basis: "ttm",
        metrics: "is_total_revenue@annual,is_total_revenue@quarterly,is_total_revenue",
      });

      assert.deepEqual(invalidMixed.body, invalidMixedFixture);
      assert.deepEqual(invalidDepth.body, invalidDepthFixture);
      assert.deepEqual(invalidDuplicate.body, invalidDuplicateFixture);
      assert.deepEqual(invalidPin.body, invalidPinFixture);
    } finally {
      await stub.close();
    }
  });

  it("runs TypeScript SDK grouped, flat-AND, mixed-AND, paged mixed-OR, Matrix GET, and invalid checks with exact wire bodies", async () => {
    const stub = await startStubServer();
    try {
      const summary = await runTsScreenExample(stub.baseUrl);
      assert.equal(summary.groupedPageCount, 2);
      assert.deepEqual(summary.groupedTickers, ["AAPL", "MSFT", "NVDA"]);
      assert.equal(summary.terminalHasMore, false);
      assert.deepEqual(summary.flatTickers, ["AAPL", "MSFT"]);
      assert.deepEqual(summary.firstRowValueFlags, {
        is_total_revenue: ["quality_reported"],
        ratio_net_margin_pct: ["quality_calculated"],
        "growth_total_revenue:yoy": ["quality_estimated"],
      });
      assert.deepEqual(summary.mixedAndTickers, ["SYN1"]);
      assert.equal(summary.mixedOrPageCount, 2);
      assert.deepEqual(summary.mixedOrTickers, ["SYN1", "SYN2", "SYN3"]);
      assert.equal(summary.mixedOrTerminalHasMore, false);
      assert.equal(summary.row02QuarterEnd, null);
      assert.equal(summary.row02HasQuarterlyRevenue, false);
      assert.equal(summary.row03Margin, 0);
      assert.equal(summary.cursorPinChangeCode, "cursor_mismatch");
      assert.deepEqual(summary.matrixTickers, ["SYN1", "SYN2", "SYN3", "SYN4"]);
      assert.equal(summary.invalidDepthRejectedLocally, true);
      assert.equal(summary.invalidDepthHttpCode, "invalid_parameter");
      assert.equal(summary.invalidMixedHttpCode, "invalid_parameter");
      assert.equal(summary.invalidDuplicateHttpCode, "invalid_parameter");
      assert.equal(summary.invalidPinHttpCode, "invalid_parameter");
      assert.deepEqual(summary.refusals, loadFixture("refusals.expected.json").refusals);

      const groupedFixture = loadFixture("grouped-where.json");
      const flatFixture = loadFixture("flat-and.json");
      const mixedAndFixture = loadFixture("mixed-and.json");
      const mixedOrFixture = loadFixture("mixed-or.json");
      const invalidMixedFixture = loadFixture("invalid-mixed.json");
      const invalidDepthFixture = loadFixture("invalid-depth.json");
      const invalidDuplicateFixture = loadFixture("invalid-duplicate-effective.json");
      const invalidPinFixture = loadFixture("invalid-unrecognized-pin.json");

      // Compare actual emitted wire bodies (not just TS type signatures).
      assert.equal(stub.captured.length, 12);
      const [
        page1,
        page2,
        flat,
        mixedAnd,
        mixedOr1,
        mixedOr2,
        pinMismatch,
        matrixGet,
        depth,
        mixed,
        duplicate,
        pin,
      ] = stub.captured;

      assert.deepEqual(page1.query, { limit: "2" });
      assert.deepEqual(page1.body, groupedFixture);
      assert.deepEqual(page2.query, { limit: "2", cursor: "stub_screen_page_2" });
      assert.deepEqual(page2.body, groupedFixture);
      assert.deepEqual(flat.query, { limit: "2" });
      assert.deepEqual(flat.body, flatFixture);

      assert.deepEqual(mixedAnd.query, { limit: "2" });
      assert.deepEqual(mixedAnd.body, mixedAndFixture);
      assertMixedOverridesPreserved(mixedAnd.body, "and");

      assert.deepEqual(mixedOr1.query, { limit: "2" });
      assert.deepEqual(mixedOr1.body, mixedOrFixture);
      assertMixedOverridesPreserved(mixedOr1.body, "or");
      assert.deepEqual(mixedOr2.query, { limit: "2", cursor: "stub_mixed_or_page_2" });
      assert.deepEqual(mixedOr2.body, mixedOrFixture);

      assert.equal(pinMismatch.query.cursor, "stub_mixed_or_page_2");
      assert.deepEqual(pinMismatch.body.sort, { field: "is_total_revenue", basis: "ttm", direction: "desc" });

      assert.equal(matrixGet.method, "GET");
      assert.equal(matrixGet.pathname, "/v1/metrics/matrix");
      assert.deepEqual(matrixGet.query, {
        company: "SYN1,SYN2,SYN3,SYN4",
        basis: "ttm",
        metrics: "is_total_revenue@annual,is_total_revenue@quarterly,is_total_revenue",
      });

      assert.deepEqual(depth.body, invalidDepthFixture);
      assert.deepEqual(mixed.body, invalidMixedFixture);
      assert.deepEqual(duplicate.body, invalidDuplicateFixture);
      assert.deepEqual(pin.body, invalidPinFixture);
    } finally {
      await stub.close();
    }
  });

  it("matches the synthetic expected responses verbatim and catches dropped overrides", async () => {
    const stub = await startStubServer();
    try {
      const mixedAndExpected = loadFixture("mixed-and.expected.json").response;
      const mixedOrExpected = loadFixture("mixed-or.expected.json").pages;
      const mixedMatrixExpected = loadFixture("mixed-matrix.expected.json").response;

      const andRes = await fetch(new URL("/v1/screen?limit=2", stub.baseUrl), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(loadFixture("mixed-and.json")),
      });
      assert.equal(andRes.status, 200);
      assert.deepEqual(await andRes.json(), mixedAndExpected);

      const or1Res = await fetch(new URL("/v1/screen?limit=2", stub.baseUrl), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(loadFixture("mixed-or.json")),
      });
      const or1 = await or1Res.json();
      assert.deepEqual(or1, mixedOrExpected[0]);

      const or2Res = await fetch(new URL(`/v1/screen?limit=2&cursor=${encodeURIComponent(or1.next_cursor)}`, stub.baseUrl), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(loadFixture("mixed-or.json")),
      });
      assert.deepEqual(await or2Res.json(), mixedOrExpected[1]);

      const matrixUrl = new URL("/v1/metrics/matrix", stub.baseUrl);
      matrixUrl.searchParams.set("company", "SYN1,SYN2,SYN3,SYN4");
      matrixUrl.searchParams.set("basis", "ttm");
      matrixUrl.searchParams.set("metrics", "is_total_revenue@annual,is_total_revenue@quarterly,is_total_revenue");
      const matrixRes = await fetch(matrixUrl);
      assert.equal(matrixRes.status, 200);
      assert.deepEqual(await matrixRes.json(), mixedMatrixExpected);

      // Colon-bearing quarterly YoY selector through MetricsApi preserves exact encoding/decoding.
      const config = new Configuration({ basePath: stub.baseUrl, accessToken: "invd_local_stub" });
      const metrics = new MetricsApi(config);
      const yoyMatrix = await metrics.listMetricsMatrix({
        company: "SYN1,SYN4",
        basis: "ttm",
        metrics: "growth_total_revenue:yoy@quarterly,is_total_revenue",
      });
      assert.equal(yoyMatrix.data[0].values["growth_total_revenue:yoy@quarterly"], 24);
      assert.equal(yoyMatrix.data[1].values["growth_total_revenue:yoy@quarterly"], 45);
      const staleQuarter = yoyMatrix.data[1].period_ends?.quarterly;
      assert.equal(staleQuarter instanceof Date ? staleQuarter.toISOString().slice(0, 10) : staleQuarter, "2024-01-31");

      // Negative check: dropping an override from mixed-and fails assertMixedOverridesPreserved.
      const dropped = structuredClone(loadFixture("mixed-and.json"));
      delete dropped.where.and[1].basis;
      assert.throws(() => assertMixedOverridesPreserved(dropped, "and"));
    } finally {
      await stub.close();
    }
  });

  it("keeps members a later API version adds to a problem, and its nested issues, through the SDK", async () => {
    process.env.STUB_PROBLEM_EXTRA = JSON.stringify({ future_member: { kept: true } });
    const stub = await startStubServer();
    try {
      const screen = new ScreenApi(new Configuration({ basePath: stub.baseUrl, accessToken: "invd_local_stub" }));
      const request = ScreenCompaniesRequestFromJSON(loadFixture("invalid-duplicate-effective.json"));
      const refused = await screen.screenCompanies({ screenCompaniesRequest: request, limit: 2 }).then(() => undefined, (error) => error);
      const problem = await toApiError(refused);
      assert.equal(problem.code, "invalid_parameter");
      assert.equal(problem.action, "edit");
      assert.equal(problem.retryable, false);
      assert.equal(problem.response.headers.get("x-credits-charged"), "0");
      assert.deepEqual(problem.body.future_member, { kept: true });
      assert.equal(problem.errors.length, 1);
      assert.equal(problem.errors[0].path, "/columns");
      assert.deepEqual(problem.errors[0].future_member, { kept: true });
      assert.ok(problem.errors[0].remedy.length > 0);
    } finally {
      delete process.env.STUB_PROBLEM_EXTRA;
      await stub.close();
    }
  });

  it("cannot include registration-only subjects in Company Screen requests or responses", async () => {
    const stub = await startStubServer();
    try {
      // TS SDK ScreenCompaniesRequest strictly rejects unknown registration/pre-IPO switches locally.
      assert.throws(() =>
        ScreenCompaniesRequestFromJSON({
          ...loadFixture("grouped-where.json"),
          include_pre_ipo: true,
        }),
      );
      assert.throws(() =>
        ScreenCompaniesRequestFromJSON({
          ...loadFixture("grouped-where.json"),
          include_registrations: true,
        }),
      );

      // Raw HTTP attempts to query registration-only fields or switches are refused with HTTP 400 (0 credits).
      for (const badBody of [
        { basis: "ttm", where: { and: [{ field: "offering_id", op: "eq", value: "0000000001-26-000001" }] } },
        { ...loadFixture("grouped-where.json"), include_pre_ipo: true },
      ]) {
        const res = await fetch(new URL("/v1/screen?limit=2", stub.baseUrl), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(badBody),
        });
        assert.equal(res.status, 400);
        assert.equal(res.headers.get("x-credits-charged"), "0");
        const problem = await res.json();
        assert.equal(problem.code, "invalid_parameter");
      }

      // Sanity check: ScreenApi still instantiates cleanly.
      const screen = new ScreenApi(new Configuration({ basePath: stub.baseUrl, accessToken: "invd_local_stub" }));
      assert.equal(typeof screen.screenCompanies, "function");
    } finally {
      await stub.close();
    }
  });
});
