// Offline fixture based on the verified table shapes. Non-target amounts are synthetic.
import type { FilingTransport } from "./filing-evidence.ts";

const identity = (year: 2024 | 2025) => {
  const accession = year === 2024 ? "0000950170-24-087843" : "0000950170-25-100235";
  const filename = `msft-${year}0630.htm`;
  const id = year === 2024 ? "d191daa0-fba6-5458-a445-350836c96938" : "4fe9987e-a57a-596c-83f1-6a84a5ff1b91";
  const url = `https://www.sec.gov/Archives/edgar/data/789019/${accession.replaceAll("-", "")}/${filename}`;
  return { accession, filename, id, url };
};
const segments = ["Productivity and Business Processes", "Intelligent Cloud", "More Personal Computing", "Total"];
const head = (label: string) => [label, "", "", ""];
const row = (label: string, a = "$1,234", b = "$2,345", c = "$3,456") => [label, a, b, c];

export function microsoftOfflineDoc(year: 2024 | 2025) {
  const { accession, filename, id, url } = identity(year);
  const first = year === 2024 ? 1337 : 1181;
  const last = year === 2024 ? 1337 : 1217;
  const blocks = Array.from({ length: last - first + 1 }, (_, i) => {
    const block_id = `b${String(first + i).padStart(5, "0")}`;
    return { id: block_id, citation: { version_id: id, block_id }, kind: "paragraph", text: "Other context in selection" };
  });
  if (year === 2025) {
    blocks[0].text = "The primary profitability measure used by the CODM to review segment operating results is operating income. During the periods presented, we reported our financial performance based on the following segments: Productivity and Business Processes, Intelligent Cloud, and More Personal Computing.";
    blocks[1].text = "We have recast certain prior period amounts to conform to the way we internally manage and monitor our business. Refer to Note 1 – Accounting Policies for further information.";
  }
  const lastBlock = blocks.at(-1)!;
  const table = { columns: ["(In millions) Year Ended June 30,", String(year), String(year - 1), String(year - 2)],
    periods: [null, `Y:${year}`, `Y:${year - 1}`, `Y:${year - 2}`], unit: "USD", scale: "millions", scale_text: "(In millions)",
    continuation_of: null, continued_by: null,
    rows: year === 2024 ? [head("Revenue"), ...segments.map(s => row(s)), head("Operating Income"),
      ...segments.map(s => s === "Intelligent Cloud" ? row(s, "49,584", "37,884", "33,203") : row(s))]
      : segments.flatMap(s => [head(s), row("Revenue"), row("Cost of revenue"), row("Operating expenses"),
        s === "Intelligent Cloud" ? row("Operating Income", "$44,589", "$37,813", "$28,411") : row("Operating Income")]),
  };
  const body = { version: { accession, filename, id }, source: { url, form: "10-K", role: "primary", filed_at: `${year}-07-30T20:00:00Z` },
    selection: { status: "ok", reason: null, truncated: false, next_block: null, first_ordinal: first, last_ordinal: last,
      blocks: year === 2024 ? "b01337" : "b01181-b01217" }, blocks: [...blocks.slice(0, -1), { ...lastBlock, kind: "table", table }] };
  return { body, table };
}

export function microsoftOfflineSearch(year: 2024 | 2025) {
  const { accession, filename, id, url } = identity(year);
  return { operations: ["searchFilings"], data: [{ accession, filename, version_id: id, form: "10-K", filing_date: `${year}-07-30`,
    citation: { accession, filename, version_id: id, source: { url } },
    document_spans: [{ blocks: [{ block_id: year === 2024 ? "b01337" : "b01217" }] }] }], has_more: false, next_cursor: null,
    meta: { coverage: { state: "partial" }, index: { completeness: "partial", reasons: ["held_gap"] } } };
}

export function microsoftOfflineTransport(): Pick<FilingTransport, "call"> {
  return { async call(name, args) {
    if (name === "search_filings") return { structuredContent: microsoftOfflineSearch(args.filed_from === "2024-07-30" ? 2024 : 2025) };
    const year = args.blocks === "b01337" ? 2024 : 2025;
    return { structuredContent: { operations: ["getDocumentVersion"], data: microsoftOfflineDoc(year).body } };
  } };
}
