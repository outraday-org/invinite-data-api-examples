// Offline only. Paragraph excerpts and links are from the cited SEC originals;
// the versions, block selectors and MCP envelopes are synthetic, not coverage evidence.
import type { FilingTransport } from "./filing-evidence.ts";

const documents = {
  "8-K": { accession: "0000320193-25-000055", day: "2025-05-01", filename: "a8-kex991q2202503292025.htm", role: "exhibit",
    versionId: "e5fa5b05-0000-4000-8000-000000000001", ordinal: 17, section: ["Apple reports second quarter results"],
    text: "The board of directors has also authorized an additional program to repurchase up to $100 billion of the Company’s common stock." },
  "10-Q": { accession: "0000320193-25-000057", day: "2025-05-02", filename: "aapl-20250329.htm", role: "primary",
    versionId: "e5fa5b05-0000-4000-8000-000000000002", ordinal: 203, section: ["Note 7 – Shareholders’ Equity"],
    text: "During the six months ended March 29, 2025, the Company repurchased 208 million shares of its common stock for $48.3 billion." },
};

export function appleOfflineSource(form: keyof typeof documents) {
  const { accession, filename, versionId, ordinal, day, role, text, section } = documents[form];
  const url = `https://www.sec.gov/Archives/edgar/data/320193/${accession.replaceAll("-", "")}/${filename}`;
  const blockId = `b${String(ordinal).padStart(5, "0")}`;
  const identity = { accession, filename, version_id: versionId };
  const search = { operations: ["searchFilings"], data: [{ ...identity, form, filing_date: day, text,
    citation: { ...identity, source: { url } }, document_spans: [{ blocks: [{ block_id: blockId }] }] }],
  has_more: false, next_cursor: null as string | null, meta: { coverage: { state: "complete" }, index: { completeness: "complete", reasons: [] } } };
  const read = { operations: ["getDocumentVersion"], data: { version: { accession, filename, id: versionId },
    source: { url, form, role, filed_at: `${day}T20:30:21Z` },
    selection: { blocks: blockId, first_ordinal: ordinal, last_ordinal: ordinal, status: "ok", reason: null,
      truncated: false, next_block: null },
    blocks: [{ kind: "paragraph", id: blockId, text, section_path: [...section],
      citation: { version_id: versionId, block_id: blockId } }] } };
  return { search, read };
}

export function appleOfflineTransport(): Pick<FilingTransport, "call"> {
  return { async call(name, args) {
    for (const form of ["8-K", "10-Q"] as const) {
      const { search, read } = appleOfflineSource(form);
      if (name === "search_filings" && args.form === form) return { structuredContent: search };
      if (name === "read_filing" && args.version_id === read.data.version.id && args.blocks === read.data.selection.blocks) {
        return { structuredContent: read };
      }
    }
    return { isError: true };
  } };
}
