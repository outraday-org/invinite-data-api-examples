import assert from "node:assert/strict";
import { test } from "node:test";
import { connectFilingData, verifyCatalog } from "@invinite-examples/research-data/transport";
import contract from "@invinite-examples/research-data/filing-tool-contract" with { type: "json" };
import { readArgs, readResult, searchArgs, searchResult } from "./test-fixtures.ts";

function server({ pages = [{ tools: contract }] as { tools: typeof contract; nextCursor?: string }[], status = 200,
  stall = "", raw, result, redirect = false, protocol }: { pages?: { tools: typeof contract; nextCursor?: string }[]; status?: number;
  stall?: string; raw?: () => Response; result?: unknown; redirect?: boolean; protocol?: string } = {}) {
  const requests: { method: string; params: unknown }[] = [];
  const started = Promise.withResolvers<AbortSignal>();
  let page = 0;
  const fetcher: typeof fetch = async (input, init) => {
    assert.equal(String(input), "https://api.data.invinite.com/mcp");
    assert.equal(init?.redirect, "error");
    assert.equal(new Headers(init.headers).get("authorization"), "Bearer offline-data");
    if (init.method === "GET") return new Response(null, { status: 405 });
    const { method, params, id } = JSON.parse(String(init.body));
    requests.push({ method, params });
    if (method === stall) {
      const signal = init.signal!;
      started.resolve(signal);
      if (!signal.aborted) await new Promise<void>(resolve => signal.addEventListener("abort", () => resolve(), { once: true }));
      signal.throwIfAborted();
    }
    if (redirect) return new Response(null, { status: 302, headers: { Location: "https://example.test/mcp" } });
    if (method.startsWith("notifications/")) return new Response(null, { status: 202 });
    const respond = (result: unknown) => Response.json({ jsonrpc: "2.0", id, result });
    if (method === "initialize") return respond({ protocolVersion: protocol ?? params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "offline", version: "0" } });
    if (method === "tools/list") return respond(pages[page++]);
    assert.equal(method, "tools/call");
    if (raw) return raw();
    if (status !== 200) return new Response("private error", { status });
    return respond(result ?? (params.name === "search_filings" ? searchResult() : readResult()));
  };
  return { requests, fetcher, started: started.promise };
}
const signal = () => new AbortController().signal;

test("catalog verifies both schemas, rejects duplicates, and ignores unrelated tools", () => {
  assert.doesNotThrow(() => verifyCatalog([...contract, { name: "unrelated" }]));
  assert.throws(() => verifyCatalog(contract.slice(1)), { code: "schema" });
  assert.throws(() => verifyCatalog([...contract, contract[0]]), { code: "schema" });
  assert.throws(() => verifyCatalog([{ ...contract[0], execution: { taskSupport: "required" } }, contract[1]]), { code: "schema" });
  const drift = structuredClone(contract);
  drift[0].inputSchema.properties.blocks!.type = "array";
  assert.throws(() => verifyCatalog(drift), { code: "schema" });
});

test("real Streamable HTTP client discovers both pages and only dispatches valid approved tools", async () => {
  const { requests, fetcher } = server({ pages: [{ tools: [contract[0]], nextCursor: "second" }, { tools: contract.slice(1) }] });
  const data = await connectFilingData("offline-data", signal(), fetcher);
  try {
    await assert.rejects(data.call("write_trade" as never, {}, signal()), { code: "refused" });
    for (const invalid of [{ q: " " }, { q: "ab", limit: 50 }, { q: "ab", cursor: "any" }, { q: "x".repeat(257) },
      { q: "sales", extra: "secret" }, { q: "sales", filed_from: "2026-02-31" }]) {
      await assert.rejects(data.call("search_filings", invalid, signal()), { code: "arguments" });
    }
    await assert.rejects(data.call("read_filing", { version_id: "guess" }, signal()), { code: "arguments" });
    await assert.rejects(data.call("read_filing", { ...readArgs, blocks: "b00001-b99999" }, signal()), { code: "arguments" });
    await assert.rejects(data.call("read_filing", { ...readArgs, blocks: "b00321,b00321" }, signal()), { code: "arguments" });
    assert.equal(requests.filter(request => request.method === "tools/call").length, 0);
    assert.deepEqual(await data.call("search_filings", searchArgs, signal()), searchResult());
    assert.deepEqual(await data.call("read_filing", readArgs, signal()), readResult());
    assert.deepEqual(requests.map(request => request.method), ["initialize", "notifications/initialized", "tools/list", "tools/list", "tools/call", "tools/call"]);
    assert.deepEqual(requests.slice(-2).map(request => request.params), [
      { name: "search_filings", arguments: searchArgs }, { name: "read_filing", arguments: { ...readArgs, max_chars: 12000 } },
    ]);
  } finally { await data.close(); }
});

test("filing-only transport explicitly refuses financials, screen, call_api and IPO tools from candidate catalog", async () => {
  const candidateCatalog = [
    ...contract,
    { name: "get_financials", inputSchema: { type: "object" }, outputSchema: contract[0].outputSchema, annotations: contract[0].annotations },
    { name: "screen_companies", inputSchema: { type: "object" }, outputSchema: contract[0].outputSchema, annotations: contract[0].annotations },
    { name: "call_api", inputSchema: { type: "object" }, outputSchema: contract[0].outputSchema, annotations: contract[0].annotations },
    { name: "get_ipo_financials", inputSchema: { type: "object" }, outputSchema: contract[0].outputSchema, annotations: contract[0].annotations },
  ] as unknown as typeof contract;
  const { requests, fetcher } = server({ pages: [{ tools: candidateCatalog }] });
  const data = await connectFilingData("offline-data", signal(), fetcher);
  try {
    for (const denied of ["get_financials", "screen_companies", "call_api", "get_ipo_financials", "getIpoFinancials", "list_ipos"]) {
      await assert.rejects(data.call(denied as never, {}, signal()), { code: "refused" });
    }
    assert.equal(requests.filter(request => request.method === "tools/call").length, 0);
  } finally { await data.close(); }
});

test("discovery refuses cursor loops, redirects and incompatible protocol versions", async () => {
  const cycle = server({ pages: [{ tools: [], nextCursor: "repeat" }, { tools: [], nextCursor: "repeat" }] });
  await assert.rejects(connectFilingData("offline-data", signal(), cycle.fetcher), { code: "schema" });
  const redirect = server({ redirect: true });
  await assert.rejects(connectFilingData("offline-data", signal(), redirect.fetcher), { code: "transport" });
  assert.equal(redirect.requests.length, 1);
  const incompatible = server({ protocol: "1900-01-01" });
  await assert.rejects(connectFilingData("offline-data", signal(), incompatible.fetcher), { code: "transport" });
  assert.deepEqual(incompatible.requests.map(request => request.method), ["initialize"]);
});

test("safe failures distinguish HTTP status, tool refusal, malformed result and oversized body", async () => {
  for (const [status, code] of [[401, "credentials"], [402, "limit"], [403, "denied"], [429, "limit"], [504, "timeout"]] as const) {
    const { fetcher, requests } = server({ status });
    const data = await connectFilingData("offline-data", signal(), fetcher);
    try {
      await assert.rejects(data.call("search_filings", searchArgs, signal()), { code });
      assert.equal(requests.filter(request => request.method === "tools/call").length, 1);
    } finally { await data.close(); }
  }
  for (const [options, code] of [
    [{ result: { isError: true, content: [{ type: "text", text: "private error" }] } }, "refused"],
    [{ result: { content: [], structuredContent: { operations: ["searchFilings"], data: "bad", next: "" } } }, "malformed"],
    [{ raw: () => new Response("x".repeat(513 * 1024), { headers: { "content-type": "application/json" } }) }, "size"],
  ] as const) {
    const data = await connectFilingData("offline-data", signal(), server(options).fetcher);
    try { await assert.rejects(data.call("search_filings", searchArgs, signal()), { code }); }
    finally { await data.close(); }
  }
});

test("a tool-level quota, rate or delivery refusal never triggers another billable call", async () => {
  for (const [status, reason, code] of [
    [402, "insufficient_credits", "limit"],
    [429, "rate_limited", "limit"],
    [503, "unavailable", "transport"],
  ] as const) {
    const { fetcher, requests } = server({
      result: { isError: true, content: [{ type: "text", text: `Error ${status} (${reason}) from searchFilings: upstream detail` }] },
    });
    const data = await connectFilingData("offline-data", signal(), fetcher);
    try {
      await assert.rejects(data.call("search_filings", searchArgs, signal()), { code });
      assert.equal(requests.filter(request => request.method === "tools/call").length, 1);
    } finally { await data.close(); }
  }
});

test("cancellation reaches discovery and in-flight requests at fetch", async () => {
  const discovery = server({ stall: "tools/list" });
  const run = new AbortController();
  const pending = assert.rejects(connectFilingData("offline-data", run.signal, discovery.fetcher), { code: "cancelled" });
  const discoverySignal = await discovery.started;
  run.abort();
  assert.equal(discoverySignal.aborted, true);
  await pending;

  const { fetcher, started } = server({ stall: "tools/call" });
  const data = await connectFilingData("offline-data", signal(), fetcher);
  const call = new AbortController();
  try {
    const rejected = assert.rejects(data.call("search_filings", searchArgs, call.signal), { code: "timeout" });
    const httpSignal = await started;
    call.abort(new DOMException("fixture timeout", "TimeoutError"));
    assert.equal(httpSignal.aborted, true);
    await rejected;
  } finally { await data.close(); }
});
