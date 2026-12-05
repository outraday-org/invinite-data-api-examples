import assert from "node:assert/strict";
import { test } from "node:test";
import { FILING, READ, SEARCH, Failure, filingWorkflow, type FailureCode, type FilingTransport } from "./filing-evidence.ts";
import { offlineBlock, offlineDocument, offlineHit, offlineRead, offlineSearch } from "./offline-fixture.ts";

const rejects = (promise: Promise<unknown>, code: FailureCode) => assert.rejects(promise,
  (error: unknown) => error instanceof Failure && error.code === code);

function setup({ search = offlineSearch() as unknown, read = offlineRead() as unknown, rest = offlineDocument() as unknown } = {}) {
  const calls: unknown[] = [];
  const run = new AbortController();
  const transport: FilingTransport = {
    async call(name, args) {
      calls.push([name, args]);
      const value = name === "search_filings" ? search : read;
      if (value instanceof Error) throw value;
      return value;
    },
    async readExact() { calls.push("rest"); return rest; },
  };
  return { calls, run, workflow: filingWorkflow(transport, run.signal) };
}

test("reserves bounded attempts, rejects out-of-order calls, and preserves structured evidence despite clipped preview", async () => {
  const { calls, workflow } = setup();
  await rejects(workflow.read(), "order");
  const search = workflow.search();
  await Promise.all([search, rejects(workflow.search(), "repeated"), rejects(workflow.read(), "order")]);
  await Promise.all([workflow.read(), rejects(workflow.read(), "repeated")]);
  assert.deepEqual(calls, [["search_filings", SEARCH], ["read_filing", READ]]);
  assert.equal(workflow.evidence?.filing.url, FILING.url);
  assert.deepEqual(workflow.evidence?.block, offlineBlock());
  assert.equal(workflow.evidence?.path, "mcp");
});

test("search distinguishes complete no-match, incomplete no-match, wrong identity and malformed envelopes", async () => {
  const empty = offlineSearch([]);
  await rejects(setup({ search: empty }).workflow.search(), "noMatch");
  for (const mutate of [
    (page: typeof empty.structuredContent) => { page.meta.index.completeness = "partial"; },
    (page: typeof empty.structuredContent) => { page.meta.index.completeness = "unknown"; },
    (page: typeof empty.structuredContent) => { page.has_more = true; page.next_cursor = "more"; },
  ]) {
    const result = structuredClone(empty);
    mutate(result.structuredContent);
    await rejects(setup({ search: result }).workflow.search(), "incompleteSearch");
  }
  for (const patch of [{ accession: "wrong" }, { version_id: "wrong" }]) {
    await rejects(setup({ search: offlineSearch([{ ...offlineHit(), ...patch }]) }).workflow.search(), "identity");
  }
  await rejects(setup({ search: { content: [{ type: "text", text: "not evidence" }] } }).workflow.search(), "malformed");
});

const htmlTable = `<table><tr><th>Offline fixture</th></tr>${"<tr><td>offline</td></tr>".repeat(3)}</table>`;

test("uses a later citable hit on the same bounded page, without adding a search call", async () => {
  const uncited = { ...offlineHit(), document_spans: [{ blocks: [{ block_id: "b00100" }] }] };
  await rejects(setup({ search: offlineSearch([uncited]) }).workflow.search(), "missingSearchCitation");
  const { calls, workflow } = setup({ search: offlineSearch([uncited, offlineHit()]) });
  await workflow.search();
  await workflow.read();
  assert.equal(workflow.evidence?.searchCitation.block_id, "b00690");
  assert.deepEqual(calls, [["search_filings", SEARCH], ["read_filing", READ]]);
});

test("uses REST once only when a complete exact block has an HTML representation but no structured table", async () => {
  const { table: _, ...block } = offlineBlock();
  const read = offlineRead(offlineDocument({ ...block, html: htmlTable }));
  const { calls, workflow } = setup({ read });
  await workflow.search();
  await workflow.read();
  await rejects(workflow.read(), "repeated");
  assert.equal(workflow.evidence?.path, "rest");
  assert.deepEqual(calls, [["search_filings", SEARCH], ["read_filing", READ], "rest"]);
});

test("wrong, partial, denied, malformed and heading-only evidence never authorize fallback", async () => {
  const { table: _, ...block } = offlineBlock();
  const truncated = offlineDocument({ ...block, html: htmlTable });
  truncated.selection.truncated = true;
  const wrong = offlineDocument();
  wrong.source.url = "https://example.org/not-the-sec";
  const cases: [unknown, FailureCode][] = [
    [offlineRead(truncated), "partial"],
    [offlineRead(wrong), "identity"],
    [offlineRead(offlineDocument(block)), "partial"],
    [offlineRead(offlineDocument({ ...block, html: "<table><tr><td>offline</td></tr></table>" })), "partial"],
    [offlineRead(offlineDocument({ ...block, kind: "heading" })), "partial"],
    [offlineRead(offlineDocument({ ...block, table: { columns: [], rows: [] } })), "partial"],
    [offlineRead(offlineDocument({ ...block, table: { columns: [], rows: ["invalid"] } })), "malformed"],
    [{ isError: true, content: [{ type: "text", text: "Error 403 (scope_denied) from getDocumentVersion: secret detail" }] }, "denied"],
    [{ ...offlineRead(), isError: true }, "refused"],
    [{ structuredContent: { data: offlineDocument(), operations: ["getFiling", "getDocumentVersion"] } }, "malformed"],
    [new Error("private upstream failure"), "transport"],
  ];
  for (const [read, code] of cases) {
    const { calls, workflow } = setup({ read });
    await workflow.search();
    await rejects(workflow.read(), code);
    assert.equal(workflow.evidence, undefined);
    assert.equal(calls.length, 2);
  }
});

test("cancellation while reading is not rescued by fallback, and timeouts are distinct", async () => {
  const { calls, workflow } = setup();
  await workflow.search();
  const read = new AbortController();
  const pending = workflow.read(read.signal);
  read.abort();
  await rejects(pending, "cancelled");
  assert.equal(workflow.evidence, undefined);
  assert.equal(calls.length, 2);
  const timed = new AbortController();
  timed.abort(new DOMException("offline", "TimeoutError"));
  const second = setup();
  await rejects(second.workflow.search(timed.signal), "timeout");
  assert.deepEqual(second.calls, []);
});
