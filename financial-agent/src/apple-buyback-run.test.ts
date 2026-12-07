import assert from "node:assert/strict";
import { test } from "node:test";
import { runAppleBuybacks } from "./apple-buyback-run.ts";
import { appleOfflineTransport } from "./apple-buyback-fixture.ts";
import { offlineModelResponse } from "./offline-fixture.ts";
import { APPLE_TOOLS, MODEL } from "./pi-session.ts";

function setup(width = 80, offline = true) {
  const out: string[] = [];
  const err: string[] = [];
  const terminal = { stdout: (s: string) => out.push(s), stderr: (s: string) => err.push(s), offline, width };
  const controller = new AbortController();
  const transport = appleOfflineTransport();
  let turn = 0;
  const fetcher: typeof fetch = async (_input, init) => {
    const request = JSON.parse(String(init?.body));
    assert.deepEqual(request.tools.map((tool: { name: string }) => tool.name), [...APPLE_TOOLS]);
    return offlineModelResponse(MODEL, turn + 1, APPLE_TOOLS[turn++]);
  };
  return { terminal, controller, transport, fetcher, out, err, get turns() { return turn; } };
}

test("offline Pi Apple case renders validated facts, periods and both original links", async () => {
  const f = setup();
  assert.equal(await runAppleBuybacks(f.transport, "fake-key", f.controller.signal, f.terminal, f.fetcher), 0);
  assert.equal(f.turns, 3);
  assert.deepEqual(f.err, []);
  const text = f.out.join("\n");
  assert.match(text, /^\[OFFLINE FIXTURE — not a live run\]/u);
  assert.match(text, /Finding both Apple filings…\nOpening the exhibit and Note 7 passages…/u);
  assert.match(text, /New authorization \(up to\) · \$100B · May 1, 2025/u);
  assert.match(text, /Actual repurchases · \$48\.3B · six months ended Mar 29, 2025/u);
  assert.match(text, /repurchases predate the new authorization/u);
  assert.doesNotMatch(text, /\$99,999,999|fake-key/u);
  assert.match(text, /8-K Exhibit 99\.1 \(SEC\):\nhttps:\/\/www\.sec\.gov\/Archives\/edgar\/data\/320193\/000032019325000055\/a8-kex991q2202503292025\.htm/u);
  assert.match(text, /10-Q Note 7 \(SEC\):\nhttps:\/\/www\.sec\.gov\/Archives\/edgar\/data\/320193\/000032019325000057\/aapl-20250329\.htm/u);
});

test("narrow Apple output wraps fact rows and leaves original URLs intact", async () => {
  const f = setup(36);
  assert.equal(await runAppleBuybacks(f.transport, "fake-key", f.controller.signal, f.terminal, f.fetcher), 0);
  const lines = f.out.at(-1)!.split("\n");
  assert(lines.filter(line => !line.startsWith("https://")).every(line => line.length <= 36));
  assert(lines.includes("  May 1, 2025"));
  assert(lines.includes("  six months ended Mar 29, 2025"));
  assert.deepEqual(lines.filter(line => line.startsWith("https://")).map(line => line.split("/").at(-1)),
    ["a8-kex991q2202503292025.htm", "aapl-20250329.htm"]);
});

test("partial evidence is incomplete with no fallback or raw data errors", async () => {
  const f = setup(80, false);
  const call = f.transport.call;
  f.transport.call = async (name, args, signal) => {
    if (name === "read_filing" && args.blocks === "b00203") {
      throw new Error("Authorization: Bearer fake-key\nstack at /Users/example/private");
    }
    return call(name, args, signal);
  };
  assert.equal(await runAppleBuybacks(f.transport, "fake-key", f.controller.signal, f.terminal, f.fetcher), 1);
  assert.deepEqual(f.err, ["Apple buyback evidence incomplete: Could not verify 10-Q Note 7 through Data MCP: Connection or provider request failed."]);
  assert.doesNotMatch(f.out.join("\n"), /New authorization|Actual repurchases|sec\.gov|OFFLINE|fake-key|Bearer|\/Users\//u);
});

test("missing Pi reads, provider failures and cancellation cannot produce a complete answer", async t => {
  await t.test("no tool calls", async () => {
    const f = setup();
    const fetcher: typeof fetch = async () => offlineModelResponse(MODEL, 1);
    assert.equal(await runAppleBuybacks(f.transport, "fake-key", f.controller.signal, f.terminal, fetcher), 1);
    assert.deepEqual(f.err, ["Apple buyback evidence incomplete: Pi did not verify both passages."]);
    assert.doesNotMatch(f.out.join("\n"), /\$99,999,999|New authorization/u);
  });
  await t.test("provider response is redacted", async () => {
    const f = setup(80, false);
    const fetcher: typeof fetch = async () => new Response("fake-key x-api-key /Users/private", { status: 401 });
    assert.equal(await runAppleBuybacks(f.transport, "fake-key", f.controller.signal, f.terminal, fetcher), 1);
    assert.deepEqual(f.err, ["Apple buyback evidence incomplete: Invalid credentials."]);
    assert.doesNotMatch(f.out.join("\n"), /New authorization|fake-key|x-api-key|\/Users\//u);
  });
  await t.test("cancelled while opening", async () => {
    const f = setup();
    const call = f.transport.call;
    f.transport.call = async (name, args, signal) => {
      if (name === "read_filing") f.controller.abort();
      return call(name, args, signal);
    };
    assert.equal(await runAppleBuybacks(f.transport, "fake-key", f.controller.signal, f.terminal, f.fetcher), 130);
    assert.deepEqual(f.err, ["Apple buyback evidence incomplete: Run cancelled."]);
    assert.doesNotMatch(f.out.join("\n"), /New authorization|sec\.gov/u);
  });
});
