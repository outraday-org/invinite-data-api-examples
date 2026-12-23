import assert from "node:assert/strict";
import { test } from "node:test";
import contract from "../src/filings/filing-tool-contract.json" with { type: "json" };
import { pinnedTools } from "./contract-source.ts";

test("only read-only tools with the coded answer of server 3.x can become a pin", () => {
  assert.deepEqual(pinnedTools({ tools: contract }, ["list_filings"]), [contract[2]]);
  const { outputSchema: _none, ...untyped } = contract[2];
  const old = { ...contract[2], outputSchema: { type: "object", properties: { operations: {}, data: {}, next: {} } } };
  const writes = { ...contract[2], annotations: { ...contract[2].annotations, readOnlyHint: false } };
  for (const tools of [[], [contract[2], contract[2]], [untyped], [old], [writes]]) assert.throws(() => pinnedTools({ tools }, ["list_filings"]));
});
