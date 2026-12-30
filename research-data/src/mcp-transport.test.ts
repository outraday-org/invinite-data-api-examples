import assert from "node:assert/strict";
import { test } from "node:test";
import contract from "./filings/filing-tool-contract.json" with { type: "json" };
import { connectFilingData, pinnedOutputValidator } from "./mcp-transport.ts";
import { answer, protocols } from "../test/consumer-fixtures.ts";

/** An offline stand-in for the wire. It speaks the newest revision the pinned SDK client knows unless told otherwise. */
function server({ tools = contract as unknown[], protocol = "2025-11-25", reply = answer("page_last") as unknown } = {}) {
  const requests: { method: string; params: { name?: string; arguments?: unknown } }[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    assert.equal(String(input), "https://api.data.invinite.com/mcp");
    assert.equal(new Headers(init?.headers).get("x-invinite-readonly"), "true");
    assert.equal(init?.redirect, "error");
    if (init.method === "GET") return new Response(null, { status: 405 });
    const { id, method, params } = JSON.parse(String(init.body));
    requests.push({ method, params });
    if (id === undefined) return new Response(null, { status: 202 });
    const result = method === "initialize" ? { protocolVersion: protocol, capabilities: { tools: {} }, serverInfo: { name: "offline", version: "3.0.0" } }
      : method === "tools/list" ? { tools } : reply;
    return Response.json({ jsonrpc: "2.0", id, result });
  };
  return { fetcher, calls: () => requests.filter(request => request.method === "tools/call"), requests };
}
const signal = () => new AbortController().signal;
const args = { symbol: "MSFT", form: "10-K" };

test("the client asks for 2025-11-25 and reads the answers both protocol revisions share", async () => {
  assert.deepEqual(protocols, ["2026-07-28", "2025-11-25"]);
  // 2026-07-28 adds `resultType`; the rest of the answer is the same.
  for (const reply of [answer("page_last"), { ...answer("page_last"), resultType: "complete" }]) {
    const { fetcher, requests, calls } = server({ reply });
    const data = await connectFilingData("offline", signal(), fetcher);
    try {
      assert.equal(Reflect.get(requests[0].params, "protocolVersion"), "2025-11-25");
      assert.deepEqual(await data.call("list_filings", args, signal()), reply);
      assert.deepEqual(calls()[0].params.arguments, { ...args, limit: 10 });
    } finally { await data.close(); }
  }
});

test("a server that speaks only 2026-07-28 is refused before discovery", async () => {
  const { fetcher, requests } = server({ protocol: "2026-07-28" });
  await assert.rejects(connectFilingData("offline", signal(), fetcher), { code: "transport" });
  assert.deepEqual(requests.map(request => request.method), ["initialize"]);
});

test("a stale or changed tool contract stops before any call", async () => {
  const drift = (change: (tool: typeof contract[number]) => void) => { const tools = structuredClone(contract); change(tools[0]); return tools; };
  for (const tools of [
    drift(tool => { Object.assign(tool.inputSchema.properties, { max_chars: { type: "integer", minimum: 500, maximum: 200000 } }); }),
    drift(tool => { Object.assign(tool, { outputSchema: { type: "object", properties: { operations: {}, data: {}, next: {} }, required: ["operations", "data", "next"] } }); }),
    drift(tool => { tool.annotations.readOnlyHint = false; }),
    contract.slice(1),
  ]) {
    const { fetcher, calls } = server({ tools });
    await assert.rejects(connectFilingData("offline", signal(), fetcher), { code: "schema" });
    assert.equal(calls().length, 0);
  }
  const described = drift(tool => { Object.assign(tool, { description: "new words" }); Object.assign(tool.inputSchema, { description: "new words" }); });
  await (await connectFilingData("offline", signal(), server({ tools: described }).fetcher)).close();
  const argument = drift(tool => { Object.assign(tool.inputSchema.properties, { description: { type: "string" } }); });
  await assert.rejects(connectFilingData("offline", signal(), server({ tools: argument }).fetcher), { code: "schema" });
});

test("dual-pin rollout accepts reviewed read_filing pins (with view and facts filters) and rejects unreviewed properties", async () => {
  const withFactsFilters = structuredClone(contract);
  Object.assign(withFactsFilters[0].inputSchema.properties, {
    view: { type: "string", enum: ["text", "headings"] },
    axis: { type: "string" },
    member: { type: "string" },
    period_end_gte: { type: "string" },
    period_end_lte: { type: "string" },
    dimensions: { type: "string", enum: ["none", "any"] },
    is_custom: { type: "boolean" },
  });
  await (await connectFilingData("offline", signal(), server({ tools: withFactsFilters }).fetcher)).close();

  const partialUnreviewed = structuredClone(withFactsFilters);
  Object.assign(partialUnreviewed[0].inputSchema.properties, { unreviewed_flag: { type: "boolean" } });
  await assert.rejects(connectFilingData("offline", signal(), server({ tools: partialUnreviewed }).fetcher), { code: "schema" });
});

test("a listed tool outside the three reads is never called", async () => {
  const extra = ["get_financials", "call_api", "prepare_change", "apply_change"].map(name => ({ name, inputSchema: { type: "object" } }));
  const { fetcher, calls } = server({ tools: [...contract, ...extra] });
  const data = await connectFilingData("offline", signal(), fetcher);
  try {
    for (const { name } of extra) await assert.rejects(data.call(name as never, {}, signal()), { code: "refused" });
    assert.equal(calls().length, 0);
  } finally { await data.close(); }
});

test("a refusal arrives typed through the real client, with and without structured content, and is not repeated", async () => {
  const failed = answer("cursor_mismatch");
  const { structuredContent: _dropped, ...textOnly } = failed;
  for (const reply of [failed, textOnly]) {
    const { fetcher, calls } = server({ reply });
    const data = await connectFilingData("offline", signal(), fetcher);
    try {
      await assert.rejects(data.call("list_filings", args, signal()), (error: unknown) => {
        assert.equal(Reflect.get(Object(error), "code"), "arguments");
        assert.deepEqual(Reflect.get(Object(error), "refusal").arguments, [{ path: "/cursor", reason: "conflict" }]);
        return true;
      });
      assert.equal(calls().length, 1);
    } finally { await data.close(); }
  }
});

test("the output validator accepts both branches of the pinned answer and nothing between them", () => {
  const check = pinnedOutputValidator(contract.map(tool => tool.outputSchema)).getValidator(contract[2].outputSchema);
  assert.equal(check(answer("page_first").structuredContent).valid, true);
  assert.equal(check(answer("rate_limited").structuredContent).valid, true);
  assert.equal(check({ ...Object(answer("page_first").structuredContent), ok: false }).valid, false);
  assert.equal(check({ ...Object(answer("page_first").structuredContent), extra: 1 }).valid, false);
});
