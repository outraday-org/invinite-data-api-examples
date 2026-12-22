import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ScreenCompaniesRequestFromJSON } from "@invinite-org/data-api-client";
import { loadFixture, runHttpScreenExample } from "../http-screen.mjs";
import { startStubServer } from "../stub-server.mjs";
import { runTsScreenExample } from "../ts-screen.ts";

describe("company-screen offline stub checks (HTTP + TypeScript SDK)", () => {
  it("runs HTTP two-page grouped where, flat-AND comparison, and invalid fixtures with exact wire bodies", async () => {
    const stub = await startStubServer();
    try {
      const summary = await runHttpScreenExample(stub.baseUrl);
      assert.equal(summary.groupedPageCount, 2);
      assert.deepEqual(summary.groupedTickers, ["AAPL", "MSFT", "NVDA"]);
      assert.equal(summary.terminalHasMore, false);
      assert.deepEqual(summary.flatTickers, ["AAPL", "MSFT"]);
      assert.equal(summary.invalidMixedCode, "invalid_parameter");
      assert.equal(summary.invalidDepthCode, "invalid_parameter");

      const groupedFixture = loadFixture("grouped-where.json");
      const flatFixture = loadFixture("flat-and.json");
      const invalidMixedFixture = loadFixture("invalid-mixed.json");
      const invalidDepthFixture = loadFixture("invalid-depth.json");

      assert.equal(stub.captured.length, 5);
      const [page1, page2, flat, mixed, depth] = stub.captured;

      assert.deepEqual(page1.query, { limit: "2" });
      assert.deepEqual(page1.body, groupedFixture);
      assert.deepEqual(page2.query, { limit: "2", cursor: "stub_screen_page_2" });
      assert.deepEqual(page2.body, groupedFixture);
      assert.deepEqual(flat.query, { limit: "2" });
      assert.deepEqual(flat.body, flatFixture);
      assert.deepEqual(mixed.body, invalidMixedFixture);
      assert.deepEqual(depth.body, invalidDepthFixture);
    } finally {
      await stub.close();
    }
  });

  it("runs TypeScript SDK grouped paging, flat-AND comparison, local depth-4 refusal, and HTTP 400 checks with exact wire bodies", async () => {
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
      assert.equal(summary.invalidDepthRejectedLocally, true);
      assert.equal(summary.invalidDepthHttpCode, "invalid_parameter");
      assert.equal(summary.invalidMixedHttpCode, "invalid_parameter");

      const groupedFixture = loadFixture("grouped-where.json");
      const flatFixture = loadFixture("flat-and.json");
      const invalidMixedFixture = loadFixture("invalid-mixed.json");
      const invalidDepthFixture = loadFixture("invalid-depth.json");

      // Compare actual emitted wire bodies (not just TS type signatures).
      assert.equal(stub.captured.length, 5);
      const [page1, page2, flat, depth, mixed] = stub.captured;

      assert.deepEqual(page1.query, { limit: "2" });
      assert.deepEqual(page1.body, groupedFixture);
      assert.deepEqual(page2.query, { limit: "2", cursor: "stub_screen_page_2" });
      assert.deepEqual(page2.body, groupedFixture);
      assert.deepEqual(flat.query, { limit: "2" });
      assert.deepEqual(flat.body, flatFixture);
      assert.deepEqual(depth.body, invalidDepthFixture);
      assert.deepEqual(mixed.body, invalidMixedFixture);
    } finally {
      await stub.close();
    }
  });

  it("cannot include registration-only subjects in Company Screen requests or responses", async () => {
    const stub = await startStubServer();
    try {
      // TS SDK 20.0.0 ScreenCompaniesRequest strictly rejects unknown registration/pre-IPO switches locally.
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
    } finally {
      await stub.close();
    }
  });
});
