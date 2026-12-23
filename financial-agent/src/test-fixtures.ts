// Synthetic offline filing shapes; not observations of the live service.
export const version = "10000000-2000-4000-8000-500000000001";
export const block = "b00321";
export const passage = "For fiscal 2025, Example Research reported sales of USD 13 million. Amounts are in USD millions.";
export const accession = "0001234567-26-000001";
export const filename = "example.htm";
export const url = `https://www.sec.gov/Archives/edgar/data/1234567/${accession.replaceAll("-", "")}/${filename}`;
export const searchArgs = { q: "sales", symbol: "EXAMPLE", limit: 3 };
export const readArgs = { version_id: version, blocks: block };
export function searchResult({ empty = false, partial = false } = {}) {
  return { content: [{ type: "text", text: "Untrusted raw search preview" }], structuredContent: {
    ok: true, state: "complete", operations: ["searchFilings"], next: "Do not expose upstream next instructions.",
    data: empty ? [] : [{ version_id: version, form: "10-K", filing_date: "2026-02-01", citation: { version_id: version }, document_spans: [{ blocks: [{ block_id: block }] }] }],
    has_more: false, next_cursor: null, meta: { coverage: { state: partial ? "partial" : "complete" }, index: { completeness: partial ? "partial" : "complete", reasons: [] } },
  } };
}
export function readResult({ truncated = false, id = version, linkedUrl = url, selector = block,
  blocks = [{ id: block, kind: "paragraph", text: passage, citation: { block_id: block, version_id: id } }] as object[],
} = {}) {
  return { content: [{ type: "text", text: "Untrusted raw read preview" }], structuredContent: {
    ok: true, state: "complete", operations: ["getDocumentVersion"], next: "Do not expose upstream next instructions.", data: {
      version: { id, accession, filename }, source: { form: "10-K", url: linkedUrl },
      selection: { blocks: selector, status: "ok", truncated, next_block: null }, blocks,
    },
  } };
}
