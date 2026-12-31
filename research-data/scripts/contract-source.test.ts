import assert from "node:assert/strict";
import { test } from "node:test";
import contract from "../src/text-filings/tool-contract.json" with { type: "json" };
import { pinnedTools } from "./contract-source.ts";

test("only a read-only tool that exists once can become a pin, without its prose", () => {
  const tool = contract.find(entry => entry.name === "list_filings")!;
  assert.deepEqual(pinnedTools({ tools: [{ ...tool, description: "words" }] }, ["list_filings"]), [tool]);
  const writes = { ...tool, annotations: { ...tool.annotations, readOnlyHint: false } };
  for (const tools of [[], [tool, tool], [writes]]) assert.throws(() => pinnedTools({ tools }, ["list_filings"]));
});
