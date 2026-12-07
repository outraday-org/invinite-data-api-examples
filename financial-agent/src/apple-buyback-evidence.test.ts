import assert from "node:assert/strict";
import { test } from "node:test";
import { appleBuybackWorkflow } from "./apple-buyback-evidence.ts";
import { appleOfflineSource } from "./apple-buyback-fixture.ts";
import type { FilingTransport } from "./filing-evidence.ts";

function setup() {
  const a = appleOfflineSource("8-K");
  const b = appleOfflineSource("10-Q");
  const calls: Array<{ name: string; args: Parameters<FilingTransport["call"]>[1] }> = [];
  const run = new AbortController();
  const transport: Pick<FilingTransport, "call"> = { async call(name, args) {
    calls.push({ name, args });
    const reply = [a.search, b.search, a.read, b.read][calls.length - 1];
    return { structuredContent: reply };
  } };
  return { a, b, calls, transport, run, workflow: appleBuybackWorkflow(transport, run.signal) };
}

test("Apple searches the two pinned filing dates and uses each discovered selector for exactly one read", async () => {
  const { a, b, calls, workflow } = setup();
  // Deliberately move the passage to show that the selector comes from search.
  a.search.data[0].document_spans[0].blocks[0].block_id = "b00321";
  Object.assign(a.read.data.selection, { blocks: "b00321", first_ordinal: 321, last_ordinal: 321 });
  a.read.data.blocks[0].id = a.read.data.blocks[0].citation.block_id = "b00321";
  await workflow.search();
  assert.equal(workflow.evidence, undefined);
  await workflow.read();
  const search = { symbol: "AAPL", mode: "literal", limit: 10, response_format: "detailed" };
  assert.deepEqual(calls, [
    { name: "search_filings", args: { ...search, form: "8-K", q: "additional program to repurchase", filed_from: "2025-05-01", filed_to: "2025-05-01" } },
    { name: "search_filings", args: { ...search, form: "10-Q", q: "208 million shares", filed_from: "2025-05-02", filed_to: "2025-05-02" } },
    { name: "read_filing", args: { version_id: a.read.data.version.id, blocks: "b00321", response_format: "detailed" } },
    { name: "read_filing", args: { version_id: b.read.data.version.id, blocks: "b00203", response_format: "detailed" } },
  ]);
  assert.deepEqual(workflow.evidence, {
    authorization: { kind: "authorization", currency: "USD", ceiling: 100e9, announcedOn: "2025-05-01",
      source: { cik: "0000320193", form: "8-K", accession: "0000320193-25-000055", filename: "a8-kex991q2202503292025.htm",
        url: "https://www.sec.gov/Archives/edgar/data/320193/000032019325000055/a8-kex991q2202503292025.htm",
        versionId: a.read.data.version.id, blockId: "b00321" } },
    repurchased: { kind: "repurchased", currency: "USD", amount: 48.3e9, shares: 208e6, periodMonths: 6, periodEnd: "2025-03-29",
      source: { cik: "0000320193", form: "10-Q", accession: "0000320193-25-000057", filename: "aapl-20250329.htm",
        url: "https://www.sec.gov/Archives/edgar/data/320193/000032019325000057/aapl-20250329.htm",
        versionId: b.read.data.version.id, blockId: "b00203" } },
  });
  await assert.rejects(workflow.read(), { code: "repeated" });
  assert.equal(workflow.evidence, undefined);
  assert.equal(calls.length, 4);
});

test("Apple rejects missing, ambiguous or incorrectly cited search locators", async t => {
  const cases: Record<string, (f: ReturnType<typeof setup>) => void> = {
    "missing exhibit": ({ a }) => { a.search.data = []; },
    "only 8-K wrapper": ({ a }) => { a.search.data[0].filename = "aapl-20250501.htm"; },
    "wrong form": ({ a }) => { Object.assign(a.search.data[0], { form: "10-K" }); },
    "wrong accession": ({ a }) => { a.search.data[0].accession = "0000320193-25-000056"; },
    "wrong entity in SEC citation": ({ a }) => { a.search.data[0].citation.source.url = a.read.data.source.url.replace("/320193/", "/789019/"); },
    "no block for snippet": ({ a }) => { a.search.data[0].document_spans = []; },
    "ambiguous locators": ({ a }) => { a.search.data[0].document_spans[0].blocks.push({ block_id: "b00666" }); },
    "paginated results": ({ a }) => { a.search.has_more = true; a.search.next_cursor = "more"; },
  };
  for (const [label, mutate] of Object.entries(cases)) await t.test(label, async () => {
    const f = setup();
    mutate(f);
    await assert.rejects(f.workflow.search());
    await assert.rejects(f.workflow.read());
    assert.equal(f.workflow.evidence, undefined);
    assert.equal(f.calls.length, 1);
  });
});

test("Apple search snippets cannot substitute for either validated read", async t => {
  const cases: Record<string, (f: ReturnType<typeof setup>) => void> = {
    "wrong exhibit role": ({ a }) => { a.read.data.source.role = "primary"; },
    "wrong exhibit link": ({ a }) => { a.read.data.source.url = "https://example.test/"; },
    "wrong announcement date": ({ a }) => { a.read.data.source.filed_at = "2025-05-02T00:00:00Z"; },
    "8-K item heading": ({ a }) => { a.read.data.blocks[0].text = "Item 2.02 Results of Operations and Financial Condition"; },
    "no authorization ceiling": ({ a }) => { a.read.data.blocks[0].text = a.read.data.blocks[0].text.replace("up to ", ""); },
    "wrong read version": ({ b }) => { b.read.data.version.id = "another-version"; },
    "wrong read block": ({ b }) => { b.read.data.blocks[0].citation.block_id = "b00777"; },
    "wrong note": ({ b }) => { b.read.data.blocks[0].section_path = ["Note 8 – Shareholders’ Equity"]; },
    "truncated paragraph": ({ b }) => { Object.assign(b.read.data.blocks[0], { truncated: true }); },
    "partial selection": ({ b }) => { b.read.data.selection.truncated = true; },
    "missing exact paragraph": ({ b }) => { b.read.data.blocks = []; },
    "ambiguous paragraph": ({ b }) => { b.read.data.blocks[0].text += ` ${b.read.data.blocks[0].text}`; },
    "subsequent authorization": ({ a, b }) => { b.read.data.blocks[0].text = a.read.data.blocks[0].text; },
    "wrong period end": ({ b }) => { b.read.data.blocks[0].text = b.read.data.blocks[0].text.replace("March 29", "March 30"); },
    "wrong period length": ({ b }) => { b.read.data.blocks[0].text = b.read.data.blocks[0].text.replace("six months", "three months"); },
    "49.504B cash flow amount": ({ b }) => { b.read.data.blocks[0].text = b.read.data.blocks[0].text.replace("$48.3", "$49.504"); },
  };
  for (const [label, mutate] of Object.entries(cases)) await t.test(label, async () => {
    const f = setup();
    mutate(f);
    await f.workflow.search();
    await assert.rejects(f.workflow.read());
    assert.equal(f.workflow.evidence, undefined);
  });
});

test("Apple bounds order, failures and cancellation without returning partial facts", async () => {
  const early = setup();
  await assert.rejects(early.workflow.read(), { code: "order" });
  await assert.rejects(early.workflow.search(), { code: "order" });
  assert.equal(early.calls.length, 0);

  const failed = setup();
  const original = failed.transport.call;
  failed.transport.call = async (name, args, signal) => {
    if (args.version_id === failed.b.read.data.version.id) throw new Error("secret header");
    return original(name, args, signal);
  };
  await failed.workflow.search();
  await assert.rejects(failed.workflow.read(), { code: "transport", message: "Could not verify 10-Q Note 7 through Data MCP: Connection or provider request failed." });
  assert.equal(failed.workflow.evidence, undefined);

  const stopped = setup();
  const tool = new AbortController();
  const mock = stopped.transport.call;
  stopped.transport.call = async (name, args, signal) => {
    const reply = await mock(name, args, signal);
    if (name === "read_filing") {
      tool.abort();
      assert.equal(signal.aborted, true);
    }
    return reply;
  };
  await stopped.workflow.search();
  await assert.rejects(stopped.workflow.read(tool.signal), { code: "cancelled" });
  assert.equal(stopped.calls.length, 3);
  assert.equal(stopped.workflow.evidence, undefined);

  const cancelled = setup();
  cancelled.run.abort();
  await assert.rejects(cancelled.workflow.search(), { code: "cancelled" });
  assert.equal(cancelled.calls.length, 0);
});
