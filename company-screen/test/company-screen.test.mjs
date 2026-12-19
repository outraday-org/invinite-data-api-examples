import assert from "node:assert/strict";
import { describe, it } from "node:test";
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
});
