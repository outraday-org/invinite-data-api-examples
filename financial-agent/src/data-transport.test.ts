import assert from "node:assert/strict";
import { test } from "node:test";
import { connectData, verifyCatalog } from "./data-transport.ts";
import contract from "./filing-tool-contract.json" with { type: "json" };
import { FILING, READ, SEARCH, Failure, filingWorkflow } from "./filing-evidence.ts";
import { offlineDocument, offlineRead, offlineSearch } from "./offline-fixture.ts";

function server({ catalog = contract, callStatus = 200, hang = false } = {}) {
  const requests: { method: string; params: unknown }[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    assert.equal(String(input), "https://api.data.invinite.com/mcp");
    assert.equal(init?.redirect, "error");
    assert.equal(new Headers(init.headers).get("authorization"), "Bearer offline-test");
    if (init.method === "GET") return new Response(null, { status: 405 });
    const { method, params, id } = JSON.parse(String(init.body));
    requests.push({ method, params });
    if (method.startsWith("notifications/")) return new Response(null, { status: 202 });
    const respond = (result: unknown) => Response.json({ jsonrpc: "2.0", id, result });
    if (method === "initialize") return respond({ protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "offline", version: "0" } });
    if (method === "tools/list") return respond({ tools: catalog });
    assert.equal(method, "tools/call");
    if (hang) {
      const signal = init.signal!;
      if (!signal.aborted) await new Promise<void>(resolve => signal.addEventListener("abort", () => resolve(), { once: true }));
      signal.throwIfAborted();
    }
    if (callStatus !== 200) return new Response("private error", { status: callStatus });
    return respond(params.name === "search_filings" ? offlineSearch() : offlineRead());
  };
  return { requests, fetcher };
}

test("deployed catalog check uses both schemas and ignores unrelated tools", () => {
  assert.doesNotThrow(() => verifyCatalog([...contract, { name: "unrelated" }]));
  assert.throws(() => verifyCatalog(contract.slice(1)), { code: "schema" });
  const drift = structuredClone(contract);
  drift[0].inputSchema.properties.blocks!.type = "array";
  assert.throws(() => verifyCatalog(drift), { code: "schema" });
});

test("the real MCP client discovers the catalog before issuing the two exact tool requests", async () => {
  const { requests, fetcher } = server();
  const run = new AbortController();
  const transport = await connectData("offline-test", run.signal, fetcher);
  try {
    const workflow = filingWorkflow(transport, run.signal);
    await workflow.search();
    await workflow.read();
    assert.equal(workflow.evidence?.path, "mcp");
    assert.deepEqual(requests.map(request => request.method), ["initialize", "notifications/initialized", "tools/list", "tools/call", "tools/call"]);
    assert.deepEqual(requests.slice(-2).map(request => request.params), [
      { name: "search_filings", arguments: SEARCH }, { name: "read_filing", arguments: READ },
    ]);
  } finally { await transport.close(); }
});

test("REST reads only the pinned version and block without following redirects", async () => {
  const { fetcher } = server();
  const run = new AbortController();
  const transport = await connectData("offline-test", run.signal, async (input, init) => {
    if (String(input).endsWith("/mcp")) return fetcher(input, init);
    assert.equal(String(input), `https://api.data.invinite.com/v1/document-versions/${FILING.version_id}?blocks=${FILING.block}`);
    assert.equal(init?.redirect, "error");
    assert.equal(new Headers(init.headers).get("authorization"), "Bearer offline-test");
    return Response.json(offlineDocument());
  });
  try { assert.deepEqual(await transport.readExact(run.signal), offlineDocument()); }
  finally { await transport.close(); }
});

test("HTTP failure does not retry and cancels in-flight calls at the HTTP layer", async () => {
  for (const [status, code] of [[401, "credentials"], [402, "limit"], [403, "denied"], [429, "limit"], [504, "timeout"]] as const) {
    const { fetcher, requests } = server({ callStatus: status });
    const { signal } = new AbortController();
    const transport = await connectData("offline-test", signal, fetcher);
    try {
      await assert.rejects(transport.call("search_filings", SEARCH, signal), { code });
      assert.equal(requests.filter(request => request.method === "tools/call").length, 1);
    } finally { await transport.close(); }
  }
  const { fetcher } = server({ hang: true });
  const started = Promise.withResolvers<AbortSignal>();
  const transport = await connectData("offline-test", new AbortController().signal, (input, init) => {
    if (String(init?.body).includes('"tools/call"')) started.resolve(init!.signal!);
    return fetcher(input, init);
  });
  const call = new AbortController();
  try {
    const result = transport.call("search_filings", SEARCH, call.signal);
    const rejected = assert.rejects(result, (error: unknown) => error instanceof Failure && error.code === "timeout");
    const httpSignal = await started.promise;
    call.abort(new DOMException("fixture timeout", "TimeoutError"));
    assert.equal(httpSignal.aborted, true);
    await rejected;
  } finally { await transport.close(); }
});
