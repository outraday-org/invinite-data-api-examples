import assert from "node:assert/strict";
import { test } from "node:test";
import { record, type Dict } from "./filing-contract.ts";
import { ResearchEvidence } from "./filing-research.ts";
import { answer } from "../../test/consumer-fixtures.ts";

const accession = "0000320193-26-000026";
/** The real page read of a 10-K, as the server answers it without a section lookup. */
function pageRead(change: (payload: Dict, document: Dict) => void = () => undefined) {
  const result = answer("filing_links_detailed_passage");
  const payload = record(result.structuredContent)!;
  payload.operations = ["getFiling", "getDocumentVersion"];
  change(payload, record(payload.data)!);
  return result;
}
const read = { accession, pages: "1-3", response_format: "detailed" };

test("a real page read becomes evidence with its SEC source, not the public copy's URL", () => {
  const outcome = new ResearchEvidence().receive("read_filing", read, pageRead());
  assert.deepEqual(outcome, { status: "found", data: [{ id: "S1", block: "b00001", passage: "UNITED STATES", form: "10-K", accession }] });
});

test("forged or shortened passages are never evidence", () => {
  const evidence = new ResearchEvidence();
  const block = (document: Dict) => record((document.blocks as unknown[])[0])!;
  for (const [code, change] of [
    ["malformed", (_: Dict, document: Dict) => { block(document).citation = { block_id: "b00002", version_id: record(document.version)!.id }; }],
    ["malformed", (_: Dict, document: Dict) => { block(document).citation = { block_id: "b00001", version_id: "10000000-2000-4000-8000-500000000001" }; }],
    // A block without its citation is accepted only when the answer names that as left out.
    ["malformed", (payload: Dict, document: Dict) => { delete block(document).citation; delete payload.left_out; }],
    ["malformed", (_: Dict, document: Dict) => { record(document.version)!.accession = "0000320193-26-000027"; }],
    ["malformed", (_: Dict, document: Dict) => { record(document.source)!.url = "https://storage.invinite.com/sec/4765d5384d6b2195ff48ff775f9244f9/aapl-20260926.htm"; }],
    ["partial", (_: Dict, document: Dict) => { record(document.selection)!.truncated = true; }],
    ["partial", (payload: Dict) => { payload.truncation = { returned: 1, of: 9 }; }],
    ["partial", (payload: Dict) => { Object.assign(payload, { state: "partial", truncation: { reason: "result_too_large", returned: 1, of: 9, note: "private-canary" } }); }],
  ] as const) {
    assert.throws(() => evidence.receive("read_filing", read, pageRead(change)), (error: unknown) =>
      error instanceof Error && Reflect.get(error, "code") === code && !error.message.includes("canary"));
  }
  assert.throws(() => evidence.receive("read_filing", read, pageRead(payload => { Object.assign(payload, { state: "partial", truncation: { returned: 1, of: 9 } }); })), /Only 1 of 9 parts fit; read fewer blocks per call\./u);
  assert.match(evidence.answer(JSON.stringify({ status: "supported", issuer: "UNITED STATES", answer: "x", sources: [{ id: "S1", excerpt: "UNITED STATES" }] })), /No supported answer/u);
});

test("the section is carried inside one page; a block states its own kind and no default may replace it", () => {
  const block = (n: number, own: Dict) => ({ id: `b0000${n}`, kind: "paragraph", text: `Text ${n}`, ...own });
  const receive = (blocks: Dict[], defaults: Dict = { footnote_links: [], footnote_refs: [], page_end: null, xbrl: [] }) =>
    new ResearchEvidence().receive("read_filing", read, pageRead((payload, document) => { payload.left_out = { members: "citation" }; Object.assign(document, { block_defaults: defaults, blocks }); }));
  const passages = (outcome: { data: unknown }) => (outcome.data as Dict[]).map(entry => entry.passage);
  assert.deepEqual(passages(receive([
    block(1, { section_path: ["Item 1A"] }), block(2, {}), block(3, { section_path: [] }), block(4, {}), block(5, { section_path: ["Item 7"], kind: "heading" }), block(6, { section_path: null }),
  ])), ["Item 1A\nText 1", "Item 1A\nText 2", "Text 3", "Text 4", "Item 7\nText 5", "Text 6"]);
  assert.deepEqual(passages(receive([block(1, {})])), ["Text 1"]);
  const table = { rows: [["Sales", "13"]], unit: "USD", scale: "millions" };
  assert.match(String(passages(receive([block(1, { kind: "table", table })]))[0]), /USD millions\nSales \| 13/u);
  assert.throws(() => receive([block(1, { kind: undefined })]), { code: "malformed" });
  for (const defaults of [{ kind: "table" }, { truncated: true }, { section_path: [] }]) assert.throws(() => receive([block(1, {})], defaults), { code: "malformed" });
  assert.throws(() => receive([block(1, { kind: "table", table: { ...table, cut_members: ["rows"] } })]), { code: "partial" });
  assert.throws(() => new ResearchEvidence().receive("read_filing", read, pageRead((_payload, document) => { document.cut_members = ["blocks"]; })), { code: "partial" });
});

test("a real search is discovery with its coverage; a shortened page stays incomplete", () => {
  const outcome = new ResearchEvidence().receive("search_filings", { q: "tariff", limit: 2 }, answer("filing_search"));
  assert.equal(outcome.status, "incomplete");
  const [hit] = outcome.data as Dict[];
  assert.deepEqual([hit.version_id, hit.accession, hit.form, hit.blocks], ["23ccaddb-5bdf-5b56-9311-845eac8474ed", "0000320193-25-000079", "10-K", ["b00136"]]);

  const list = answer("page_last");
  const complete = { coverage: { state: "complete" } };
  Object.assign(record(list.structuredContent)!, { meta: complete });
  const args = { symbol: "MSFT", form: "10-K", limit: 3 };
  assert.equal(new ResearchEvidence().receive("list_filings", args, list).status, "found");
  Object.assign(record(list.structuredContent)!, { state: "partial", has_more: true, truncation: { returned: 1, of: 3 } });
  assert.equal(new ResearchEvidence().receive("list_filings", args, list).status, "incomplete");
  // Without a stated coverage an empty page proves nothing.
  assert.equal(new ResearchEvidence().receive("list_filings", args, answer("empty")).status, "incomplete");
});
