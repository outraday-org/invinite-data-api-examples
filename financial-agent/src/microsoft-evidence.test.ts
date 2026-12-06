import assert from "node:assert/strict";
import { test } from "node:test";
import { Failure } from "./filing-evidence.ts";
import { microsoftWorkflow } from "./microsoft-evidence.ts";
import { microsoftOfflineDoc, microsoftOfflineSearch, microsoftOfflineTransport } from "./microsoft-fixture.ts";
import { collectMicrosoftEvidence, MICROSOFT_TOOLS, MODEL } from "./pi-session.ts";
import { offlineModelResponse } from "./offline-fixture.ts";

const reason = (code: Failure["code"]) => (err: unknown) => err instanceof Failure && err.code === code;

function fakePi(...turns: (string | undefined)[]) {
  let requests = 0;
  return {
    get requests() { return requests; },
    fetch: (async (input, init) => {
      const url = new URL(String(input));
      assert.equal(`${url.origin}${url.pathname}`, "https://api.anthropic.com/v1/messages");
      assert.ok(requests < turns.length);
      const body = JSON.parse(String(init?.body));
      assert.deepEqual(body.tools.map((tool: { name: string }) => tool.name), MICROSOFT_TOOLS);
      assert.ok(body.tools.every((tool: { input_schema: { additionalProperties: boolean } }) => tool.input_schema.additionalProperties === false));
      return offlineModelResponse(MODEL, requests + 1, turns[requests++]);
    }) as typeof fetch,
  };
}

test("Microsoft Pi hands off both pinned layouts and never uses model text as evidence", async () => {
  const model = fakePi(...MICROSOFT_TOOLS, undefined);
  const data = microsoftOfflineTransport();
  const calls: unknown[] = [];
  const tools: string[] = [];
  const result = await collectMicrosoftEvidence({ async call(name, args, signal) {
    calls.push([name, args]);
    return data.call(name, args, signal);
  } }, "offline", new AbortController().signal, name => tools.push(name), model.fetch);
  assert.deepEqual(tools, MICROSOFT_TOOLS);
  assert.equal(model.requests, 3);
  const searches = [2024, 2025].map(year => ["search_filings", { symbol: "MSFT", form: "10-K", q: "Intelligent Cloud operating income", mode: "lexical",
    filed_from: `${year}-07-30`, filed_to: `${year}-07-30`, limit: 10, response_format: "detailed" }]);
  assert.deepEqual(calls, [...searches,
    ["read_filing", { version_id: result.original.source.versionId, blocks: "b01337", response_format: "detailed" }],
    ["read_filing", { version_id: result.recast.source.versionId, blocks: "b01181-b01217", response_format: "detailed" }]]);
  assert.deepEqual([result.original.amount, result.recast.amount, result.current.amount], [49_584_000_000, 37_813_000_000, 44_589_000_000]);
  assert.equal(result.original.fiscalYear, result.recast.fiscalYear);
  assert.notEqual(result.original.basis, result.recast.basis);
  assert.equal(result.current.basis, result.recast.basis);
  assert.equal(result.current.source, result.recast.source);
  assert.equal(result.recast.source.basisBlock, "b01182");
});

test("partial and duplicate Pi traces never succeed or add extra data or model calls", async () => {
  for (const [turns, expected, dataCount] of [
    [[undefined], "missingEvidence", 0], [[MICROSOFT_TOOLS[1], undefined], "order", 0],
    [[MICROSOFT_TOOLS[0], undefined], "missingEvidence", 2],
    [[MICROSOFT_TOOLS[0], MICROSOFT_TOOLS[0], undefined], "repeated", 2],
    [[...MICROSOFT_TOOLS, MICROSOFT_TOOLS[1]], "repeated", 4],
  ] as const) {
    const model = fakePi(...turns);
    const transport = microsoftOfflineTransport();
    let calls = 0;
    await assert.rejects(collectMicrosoftEvidence({ call(...args) { calls++; return transport.call(...args); } },
      "offline", new AbortController().signal, () => {}, model.fetch), reason(expected));
    assert.equal(calls, dataCount);
    assert.equal(model.requests, turns.length);
  }
});

test("Microsoft refuses wrong source, selector, basis, currency, periods and clipped or ambiguous tables", async () => {
  type Fixture = ReturnType<typeof microsoftOfflineDoc>;
  const mutations: ((fixture: Fixture) => void)[] = [
    f => { f.body.version.id = "another-version"; },
    f => { f.body.version.accession = "0000950170-24-087843"; },
    f => { f.body.source.url = f.body.source.url.replace("789019", "1"); },
    f => { f.body.source.url = f.body.source.url.replace("www.sec.gov", "example.test"); },
    f => { f.body.source.filed_at = "2024-07-30T00:00:00Z"; },
    f => { f.body.blocks[0].id = "b12345"; },
    f => { f.body.blocks[0].kind = "table"; },
    f => { f.body.blocks[1].text = "Unrelated market risk"; },
    f => { f.body.selection.truncated = true; },
    f => { f.table.unit = "EUR"; }, f => { f.table.scale = "thousands"; },
    f => { f.table.periods[2] = "Y:2025"; }, f => { f.table.columns[0] = "Year Ended March 31"; },
    f => { f.table.rows[9][0] = "Revenue"; }, f => { f.table.rows[9][2] = "37,…"; },
    f => { f.table.rows[9][2] = "37,813.6"; }, f => { f.table.rows.pop(); },
  ];
  for (const mutate of mutations) {
    const transport = microsoftOfflineTransport();
    const fixture = microsoftOfflineDoc(2025);
    mutate(fixture);
    const run = microsoftWorkflow({ call(name, args, signal) {
      if (name === "read_filing" && args.blocks === "b01181-b01217") return Promise.resolve({ structuredContent: { operations: ["getDocumentVersion"], data: fixture.body } });
      return transport.call(name, args, signal);
    } }, new AbortController().signal);
    await run.search();
    await assert.rejects(run.read(), (err: unknown) => err instanceof Failure && ["identity", "partial"].includes(err.code));
    assert.equal(run.evidence, undefined);
  }
});

test("bounded search cannot turn missing coverage into an exact read", async () => {
  const page = microsoftOfflineSearch(2024);
  page.data[0].document_spans[0].blocks[0].block_id = "b01336";
  let calls = 0;
  const run = microsoftWorkflow({ async call() { calls++; return { structuredContent: page }; } }, new AbortController().signal);
  await assert.rejects(run.search(), reason("incompleteSearch"));
  await assert.rejects(run.read(), reason("incompleteSearch"));
  assert.equal(calls, 1);
});

test("an abort during an exact read prevents the second read and discards all evidence", async () => {
  const abort = new AbortController();
  const data = microsoftOfflineTransport();
  let calls = 0;
  const run = microsoftWorkflow({ async call(name, args, signal) {
    calls++;
    if (name === "read_filing") {
      abort.abort();
      assert.equal(signal.aborted, true);
    }
    return data.call(name, args, signal);
  } }, abort.signal);
  await run.search();
  await assert.rejects(run.read(), reason("cancelled"));
  assert.equal(calls, 3);
  assert.equal(run.evidence, undefined);
});
