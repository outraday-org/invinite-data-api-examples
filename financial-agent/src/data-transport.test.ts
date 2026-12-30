import assert from "node:assert/strict";
import { test } from "node:test";
import { connectFilingData, verifyCatalog } from "@invinite-examples/research-data/transport";
import contract from "@invinite-examples/research-data/filing-tool-contract" with { type: "json" };
import { Failure, type FilingName } from "@invinite-examples/research-data/filing-contract";
import { answer } from "@invinite-examples/research-data/test-support/consumer-fixtures";
import { readArgs, readResult, searchArgs, searchResult } from "./test-fixtures.ts";

function server({ pages = [{ tools: contract }] as { tools: typeof contract; nextCursor?: string }[], status = 200,
  stall = "", raw, result, redirect = false, protocol }: { pages?: { tools: typeof contract; nextCursor?: string }[]; status?: number;
  stall?: string; raw?: () => Response; result?: unknown; redirect?: boolean; protocol?: string } = {}) {
  const requests: { method: string; params: unknown }[] = [];
  const started = Promise.withResolvers<AbortSignal>();
  let page = 0;
  const fetcher: typeof fetch = async (input, init) => {
    assert.equal(String(input), "https://api.data.invinite.com/mcp");
    assert.equal(new Headers(init?.headers).get("x-invinite-readonly"), "true");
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
      { q: "sales", extra: "secret" }, { q: "sales", max_chars: 12000 }, { q: "sales", filed_from: "2026-02-31" }]) {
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
      { name: "search_filings", arguments: searchArgs }, { name: "read_filing", arguments: { ...readArgs, response_format: "detailed" } },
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
    [{ result: { content: [], structuredContent: { ...searchResult().structuredContent, data: "bad" } } }, "malformed"],
    [{ raw: () => new Response("x".repeat(513 * 1024), { headers: { "content-type": "application/json" } }) }, "size"],
  ] as const) {
    const data = await connectFilingData("offline-data", signal(), server(options).fetcher);
    try { await assert.rejects(data.call("search_filings", searchArgs, signal()), { code }); }
    finally { await data.close(); }
  }
});

/** A real refusal, as the server writes it for `operation`. */
function refusedCall(id: string, operation: string, issues?: object[]) {
  const reply = answer(id);
  const { error } = reply.structuredContent as { error: Record<string, unknown> };
  Object.assign(error, { operation_id: operation, detail: "upstream detail", remedy: "upstream remedy", ...(issues ? { errors: issues } : {}) });
  return { ...reply, content: [{ type: "text", text: JSON.stringify(reply.structuredContent) }] };
}

test("a coded tool refusal never triggers another billable call and never repeats upstream text", async () => {
  for (const [id, code] of [["insufficient_credits", "limit"], ["rate_limited", "limit"], ["api_maintenance", "transport"], ["permission_refused", "denied"], ["unknown_future_code", "refused"]] as const) {
    const { fetcher, requests } = server({ result: refusedCall(id, "searchFilings") });
    const data = await connectFilingData("offline-data", signal(), fetcher);
    try {
      await assert.rejects(data.call("search_filings", searchArgs, signal()), (error: unknown) => error instanceof Failure && error.code === code && !/upstream/u.test(error.message));
      assert.equal(requests.filter(request => request.method === "tools/call").length, 1);
    } finally { await data.close(); }
  }
});

test("structured issues become a fix a person can follow", async () => {
  for (const [name, args, issues, message] of [
    ["search_filings", searchArgs, [{ path: "/mode", reason: "enum", suggestion: "literal" }], "Invalid filing tool arguments. Set mode to literal."],
    ["search_filings", searchArgs, [{ path: "/filed_from", reason: "format" }, { path: "/simbol", reason: "unknown_key", suggestion: "symbol" }], "Invalid filing tool arguments. Correct filed_from. Use the argument symbol."],
    ["read_filing", readArgs, [{ path: "/blocks", reason: "format" }], "Invalid filing tool arguments. Correct blocks."],
  ] as [FilingName, object, object[], string][]) {
    const operation = name === "read_filing" ? "getDocumentVersion" : "searchFilings";
    const data = await connectFilingData("offline-data", signal(), server({ result: refusedCall("tool_validation", operation, issues) }).fetcher);
    try { await assert.rejects(data.call(name, args, signal()), { code: "arguments", message }); }
    finally { await data.close(); }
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
