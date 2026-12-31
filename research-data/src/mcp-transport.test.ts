import assert from "node:assert/strict";
import { test } from "node:test";
import contract from "./text-filings/tool-contract.json" with { type: "json" };
import { connectTextFilingData as connectFilingData } from "./text-filings/contract.ts";
import { pinnedOutputValidator } from "./mcp-transport.ts";
import { answer, protocols } from "../test/consumer-fixtures.ts";

/** A recorded answer as `/mcp` sends it: a success is its text alone. */
const read = () => ({ content: answer("page_last").content });

/** An offline stand-in for the wire. It speaks the newest revision the pinned SDK client knows unless told otherwise. */
function server({ tools = contract as unknown[], protocol = "2025-11-25", reply = read() as unknown } = {}) {
  const requests: { method: string; params: { name?: string; arguments?: unknown } }[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    assert.equal(String(input), "https://api.data.invinite.com/mcp");
    assert.equal(new Headers(init?.headers).get("x-invinite-readonly"), "true");
    assert.equal(init?.redirect, "error");
    if (init.method === "GET") return new Response(null, { status: 405 });
    const { id, method, params } = JSON.parse(String(init.body));
    requests.push({ method, params });
    if (id === undefined) return new Response(null, { status: 202 });
    const result = method === "initialize" ? { protocolVersion: protocol, capabilities: { tools: {} }, serverInfo: { name: "offline", version: "4.0.0" } }
      : method === "tools/list" ? { tools } : reply;
    return Response.json({ jsonrpc: "2.0", id, result });
  };
  return { fetcher, calls: () => requests.filter(request => request.method === "tools/call"), requests };
}
const signal = () => new AbortController().signal;
const args = { company: "MSFT", form: "10-K" };

test("the client asks for 2025-11-25 and reads the answers both protocol revisions share", async () => {
  assert.deepEqual(protocols, ["2026-07-28", "2025-11-25"]);
  // 2026-07-28 adds `resultType`; the rest of the answer is the same.
  for (const reply of [read(), { ...read(), resultType: "complete" }]) {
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

test("only a pinned output schema is interpreted; drift, references and unknown schemas are refused", () => {
  const pinned = { type: "object", properties: { ok: { const: true } }, required: ["ok"], additionalProperties: false };
  const provider = pinnedOutputValidator([pinned]);
  const check = provider.getValidator(pinned);
  assert.equal(check({ ok: true }).valid, true);
  assert.deepEqual(check({ ok: false }), { valid: false, data: undefined, errorMessage: "schema_output_invalid" });
  assert.equal(provider.getValidator({ ...pinned, required: [] })({ ok: true }).errorMessage, "schema_unsupported");
  for (const schema of [{ $ref: "https://synthetic.invalid/schema" }, { $ref: "file:///synthetic/secret" }, { $ref: "#/$defs/arbitrary" }, { type: "object", properties: { x: { $dynamicRef: "https://synthetic.invalid/dynamic" } } }, { type: "object", arbitrary: "synthetic-unknown-schema" }]) {
    assert.deepEqual(provider.getValidator(schema)({}), { valid: false, data: undefined, errorMessage: "schema_unsupported" });
    if (Reflect.has(schema, "$ref") || Reflect.has(schema, "properties")) assert.throws(() => pinnedOutputValidator([schema]), { code: "schema" });
  }
});
