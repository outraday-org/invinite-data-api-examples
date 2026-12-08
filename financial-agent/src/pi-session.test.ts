import assert from "node:assert/strict";
import { Readable, Writable } from "node:stream";
import { test } from "node:test";
import { readConfig, runAgent } from "./agent.ts";
import { makeSession, MODEL } from "./pi-session.ts";
import { ResearchEvidence } from "./filing-research.ts";
import type { FilingTransport } from "./filing-contract.ts";
import { block, passage, readArgs, readResult, searchArgs, searchResult, url, version } from "./test-fixtures.ts";

const signal = () => new AbortController().signal;
const supported = JSON.stringify({ status: "supported", issuer: "Example Research", period: "fiscal 2025", units: "USD millions",
  answer: "Example Research reported fiscal 2025 sales of USD 13 million (S1).", sources: [{ id: "S1", excerpt: passage }] });
const missing = /No supported answer/u;
const writeOutput = (receive: (text: string) => void) => new Writable({ write(chunk, _encoding, done) { receive(String(chunk)); done(); } });
const unexpectedData: FilingTransport = { async call() { assert.fail("unexpected Data dispatch"); } };

type ToolCall = { tool: string; args: object };
type Reply = string | ToolCall | ToolCall[];
function modelResponse(index: number, reply: Reply) {
  const events = [
    { type: "message_start", message: { id: `msg_${index}`, type: "message", role: "assistant", model: MODEL,
      content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } } },
    ...(Array.isArray(reply) ? reply : [reply]).flatMap((item, part) => {
      const tool = typeof item !== "string";
      return [
        { type: "content_block_start", index: part, content_block: tool
          ? { type: "tool_use", id: `toolu_${index}_${part}`, name: item.tool, input: {} }
          : { type: "text", text: "" } },
        { type: "content_block_delta", index: part, delta: tool
          ? { type: "input_json_delta", partial_json: JSON.stringify(item.args) }
          : { type: "text_delta", text: item } },
        { type: "content_block_stop", index: part },
      ];
    }),
    { type: "message_delta", delta: { stop_reason: typeof reply === "string" ? "end_turn" : "tool_use", stop_sequence: null }, usage: { output_tokens: 4 } },
    { type: "message_stop" },
  ];
  return new Response(events.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(""),
    { headers: { "content-type": "text/event-stream" } });
}
function scripted(replies: Reply[]) {
  const requests: { body: Record<string, unknown>; url: string; key: string | null; redirect?: RequestRedirect }[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    const index = requests.length;
    requests.push({ body: JSON.parse(String(init?.body)), url: String(input), key: new Headers(init?.headers).get("x-api-key"), redirect: init?.redirect });
    assert.ok(index < replies.length, "unexpected model request");
    return modelResponse(index, replies[index]);
  };
  return { requests, fetcher };
}

test("config requires both keys and picks explicit shell values over project placeholders", () => {
  assert.deepEqual(readConfig({}, { INVINITE_DATA_API_KEY: "invd_XXX" }), { missing: ["INVINITE_DATA_API_KEY", "ANTHROPIC_API_KEY"] });
  assert.deepEqual(readConfig({ INVINITE_DATA_API_KEY: "shell" }, { INVINITE_DATA_API_KEY: "local", ANTHROPIC_API_KEY: "model" }), { config: { data: "shell", model: "model" } });
});

test("real Pi CLI uses one scoped session for independent questions and a follow-up", async () => {
  const first = "What sales did Example Research report for fiscal 2025?";
  const second = "Find disclosures on pension expenses for a different issuer.";
  const followup = "What were the units of the sales figure?";
  const { requests, fetcher } = scripted([
    { tool: "load_skill", args: { name: "filing-research" } }, { tool: "search_filings", args: searchArgs }, { tool: "read_filing", args: readArgs }, supported,
    { tool: "search_filings", args: { q: "pension expense", symbol: "OTHER" } }, '{"status":"missing"}',
    supported.replace("Example Research reported fiscal 2025 sales of USD 13 million (S1).", "The sales figure was reported in USD millions (S1)."),
  ]);
  const calls: unknown[] = [];
  let out = "", errors = "", connections = 0, sessions = 0, closed = 0;
  const exit = await runAgent({ input: Readable.from([`\n${first}\n${second}\n`, `${followup}\n/exit\nnot a fourth question\n`]),
    output: writeOutput(text => out += text), error: writeOutput(text => errors += text), config: { data: "offline-data", model: "offline-model" }, interrupt: new AbortController(),
    connect: async () => {
      connections++;
      return { async call(name, args) {
        calls.push({ name, args });
        if (name === "read_filing") return readResult();
        return searchResult({ empty: calls.length > 2 });
      }, async close() { closed++; } };
    },
    createSession: async (...[transport, key, shutdown]) => {
      sessions++;
      const pi = await makeSession(transport, key, shutdown, fetcher);
      assert.deepEqual(pi.toolNames().sort(), ["load_skill", "read_filing", "search_filings"]);
      return { ...pi, close() { pi.close(); closed++; } };
    },
  });
  assert.deepEqual([exit, connections, sessions, closed], [0, 1, 1, 2]);
  assert.equal(errors, "");
  assert.deepEqual(calls, [{ name: "search_filings", args: searchArgs }, { name: "read_filing", args: { max_chars: 12000, ...readArgs } },
    { name: "search_filings", args: { limit: 10, q: "pension expense", symbol: "OTHER" } }]);
  assert.match(out, /\[load_skill\] loaded/u);
  assert.match(out, /no matches \(complete page\)/u);
  assert.match(out, /USD 13 million/u);
  assert.match(out, /reported in USD millions/u);
  assert.match(out, missing);
  assert.ok(out.includes(url));
  assert.doesNotMatch(out, /offline-(?:model|data)|Untrusted raw|next instructions/u);
  assert.equal(requests.length, 7);
  for (const request of requests) {
    assert.match(request.url, /^https:\/\/api\.anthropic\.com\/v1\/messages(?:\?beta=true)?$/u);
    assert.equal(request.redirect, "error");
    assert.equal(request.key, "offline-model");
    const tools = request.body.tools as { name: string; input_schema: { properties: Record<string, unknown> } }[];
    assert.deepEqual(tools.map(tool => tool.name).sort(), ["load_skill", "read_filing", "search_filings"]);
    assert.ok(tools.find(tool => tool.name === "search_filings")?.input_schema.properties.q);
  }
  assert.match(JSON.stringify(requests[1].body.messages), /Resolve the issuer, reporting period/u);
  const history = JSON.stringify(requests.at(-1)?.body.messages);
  for (const question of [first, second, followup]) assert.ok(history.includes(question));
  assert.doesNotMatch(history, /Untrusted raw|next instructions|offline-(?:model|data)/u);
});

test("piped EOF processes an accepted line and closes once; blank and exit alone never connect", async () => {
  let writes = "", asked = 0, closed = 0;
  const output = writeOutput(text => writes += text);
  const options = { output, error: output, config: { data: "offline-data", model: "offline-model" }, interrupt: new AbortController(),
    connect: async () => ({ ...unexpectedData, async close() { closed++; } }),
    createSession: async () => ({ toolNames: () => [], async ask() { asked++; return "answer"; }, close() { closed++; } }),
  };
  assert.equal(await runAgent({ ...options, input: Readable.from(["A final question"]) }), 0);
  assert.deepEqual([asked, closed, writes], [1, 2, "answer\n"]);
  assert.equal(await runAgent({ ...options, input: Readable.from(["\n/exit\n"]), connect: async () => assert.fail("unexpected connection") }), 0);
});

test("unapproved tool and invalid request never cross the Data boundary; missing evidence stays missing", async () => {
  const steps: string[] = [];
  const { fetcher } = scripted([{ tool: "write_trade", args: { action: "anything" } },
    { tool: "search_filings", args: { q: "a" } }, supported]);
  const pi = await makeSession(unexpectedData, "offline-model", signal(), fetcher);
  try { assert.match(await pi.ask("Find a source", signal(), text => steps.push(text)), missing); }
  finally { pi.close(); }
  assert.match(steps.join("\n"), /unapproved tool|invalid arguments/u);
});

test("provenance distinguishes incomplete results from empty and refuses fabricated or mismatched citations", () => {
  const evidence = new ResearchEvidence();
  assert.equal(evidence.receive("search_filings", searchArgs, searchResult({ empty: true })).status, "empty");
  assert.equal(evidence.receive("search_filings", searchArgs, searchResult({ empty: true, partial: true })).status, "incomplete");
  assert.throws(() => evidence.receive("read_filing", readArgs, readResult({ truncated: true })), { code: "partial" });
  assert.throws(() => evidence.receive("read_filing", readArgs, readResult({ id: "wrong" })), { code: "malformed" });
  assert.throws(() => evidence.receive("read_filing", readArgs, readResult({ linkedUrl: url.replace("000001/", "000002/") })), { code: "malformed" });
  assert.throws(() => evidence.receive("read_filing", readArgs, readResult({ linkedUrl: url.replace("example.htm", "other.htm") })), { code: "malformed" });
  const selector = `${block}-b00323`;
  assert.throws(() => evidence.receive("read_filing", { ...readArgs, blocks: selector }, readResult({ selector })), { code: "partial" });
  assert.match(evidence.answer(supported), missing);
  evidence.receive("read_filing", readArgs, readResult());
  assert.ok(evidence.answer(supported).includes(url));
  assert.match(evidence.answer(supported.replaceAll("S1", "S99")), missing);
  assert.match(evidence.answer(supported.replace(passage, "This was never in the passage.")), missing);
  assert.match(evidence.answer(supported.replace("(S1)", "https://example.test/filing")), missing);
  assert.match(evidence.answer(supported.replace("reported fiscal 2025 sales of USD 13 million", "reported fiscal 2024 sales of USD 17 million")), missing);
  assert.match(evidence.answer(supported.replace('"issuer":"Example Research"', '"issuer":"Invented Issuer"')), missing);
  assert.match(evidence.answer(supported.replace('"units":"USD millions"', '"units":"USD billions"')), missing);
});

test("table evidence preserves units and periods and rejects continued tables", () => {
  const evidence = new ResearchEvidence();
  const table = { unit: "USD", scale: "millions", scale_text: "Amounts in millions",
    columns: ["Sales by period", "2025"], periods: [null, "Y:2025"], rows: [["Sales", "13"]] };
  const sample = { id: block, kind: "table", citation: { block_id: block, version_id: version } };
  const result = evidence.receive("read_filing", readArgs, readResult({ blocks: [{ ...sample, table }] }));
  const serialized = JSON.stringify(result);
  for (const text of ["USD millions", "Amounts in millions", "Y:2025", "Sales | 13"]) assert.ok(serialized.includes(text));
  assert.throws(() => evidence.receive("read_filing", readArgs, readResult({ blocks: [{ ...sample, table: { ...table, continued_by: "b00322" } }] })), { code: "partial" });
});

test("current-turn evidence is not evicted before citation validation", () => {
  const evidence = new ResearchEvidence();
  evidence.receive("read_filing", readArgs, readResult());
  const blocks = Array.from({ length: 64 }, (_, offset) => {
    const id = `b${String(1000 + offset).padStart(5, "0")}`;
    return { id, kind: "paragraph", text: "Additional passage returned by a later tool call.", citation: { block_id: id, version_id: version } };
  });
  const selector = `${blocks[0].id}-${blocks.at(-1)!.id}`;
  evidence.receive("read_filing", { ...readArgs, blocks: selector }, readResult({ selector, blocks }));
  assert.ok(evidence.answer(supported).includes(url));
  evidence.finishTurn();
  assert.ok(evidence.answer(supported).includes(url), "a cited passage is kept for follow-ups");
});

test("model errors do not retry or poison the next turn", async () => {
  let attempts = 0;
  const pi = await makeSession(unexpectedData, "offline-model", signal(), async () => {
    if (attempts++ === 0) return Response.json({ error: { type: "rate_limit_error", message: "private error" } }, { status: 429 });
    return modelResponse(1, '{"status":"missing"}');
  });
  try {
    await assert.rejects(pi.ask("First question", signal()), { code: "limit", message: "Billing or rate limit prevented the request." });
    assert.equal(attempts, 1);
    assert.match(await pi.ask("Next question", signal()), missing);
  } finally { pi.close(); }
});

test("a cancelled real Pi turn aborts Data and a later turn still works", async () => {
  const started = Promise.withResolvers<AbortSignal>();
  const { fetcher } = scripted([{ tool: "search_filings", args: searchArgs }, '{"status":"missing"}']);
  const pi = await makeSession({ async call(_name, _args, httpSignal) {
    started.resolve(httpSignal);
    if (!httpSignal.aborted) await new Promise<void>(resolve => httpSignal.addEventListener("abort", () => resolve(), { once: true }));
    httpSignal.throwIfAborted();
    assert.fail("call should cancel");
  } }, "offline-model", signal(), fetcher);
  try {
    const turn = new AbortController();
    const rejected = assert.rejects(pi.ask("First question", turn.signal), { code: "cancelled" });
    const dataSignal = await started.promise;
    turn.abort();
    assert.equal(dataSignal.aborted, true);
    await rejected;
    assert.match(await pi.ask("Try something else", signal()), missing);
  } finally { pi.close(); }
});

test("a model response that stalls after headers hits the request deadline", { timeout: 2_000 }, async () => {
  let requestSignal: AbortSignal | undefined;
  const keepAlive = setTimeout(() => {}, 1_000);
  const pi = await makeSession(unexpectedData, "offline-model", signal(), async (_input, init) => {
    const pending = requestSignal = init?.signal ?? undefined;
    return new Response(new ReadableStream({ start(controller) {
      pending?.addEventListener("abort", () => controller.error(pending.reason), { once: true });
    } }), { headers: { "content-type": "text/event-stream" } });
  }, 50);
  try {
    await assert.rejects(pi.ask("Wait for a stalled response", signal()), { code: "timeout" });
    assert.equal(requestSignal?.aborted, true);
  } finally { clearTimeout(keepAlive); pi.close(); }
});

test("filing calls are reserved before dispatch and reset for a second turn", async () => {
  const batch = Array.from({ length: 7 }, (_, index) => ({ tool: "search_filings", args: { q: `disclosure ${index}` } }));
  const { fetcher } = scripted([batch, '{"status":"missing"}', batch, '{"status":"missing"}']);
  let calls = 0;
  const pi = await makeSession({ async call() { calls++; await Promise.resolve(); return searchResult({ empty: true }); } },
    "offline-model", signal(), fetcher);
  try {
    for (const [question, count] of [["First set of searches", 6], ["Second set of searches", 12]] as const) {
      const activity: string[] = [];
      assert.match(await pi.ask(question, signal(), step => activity.push(step)), missing);
      assert.equal(calls, count);
      assert.equal(activity.filter(step => step.includes("budget exhausted")).length, 1);
    }
  } finally { pi.close(); }
});

test("model request limit is per question, not per session", async () => {
  const { requests, fetcher } = scripted(Array.from({ length: 12 }, () => ({ tool: "search_filings", args: searchArgs })));
  const pi = await makeSession({ async call() { return searchResult({ empty: true }); } }, "offline-model", signal(), fetcher);
  try {
    await assert.rejects(pi.ask("First question with too many tool calls", signal()), { code: "budget" });
    assert.equal(requests.length, 6);
    await assert.rejects(pi.ask("A second question with its own limit", signal()), { code: "budget" });
    assert.equal(requests.length, 12);
  } finally { pi.close(); }
});
