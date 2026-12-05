// Offline fixture modeled on the canonical table wire format, not a live response.
// FY2026 Total values are the acceptance oracle in filing-search/README.md#first-demo.
import { FILING } from "./filing-evidence.ts";
import { offlineBlock, offlineDocument, offlineHit } from "./offline-fixture.ts";

export function compensationFixture() {
  const columns = ["Name and Principal Position", "Fiscal Year", "Salary ($)", "Stock Awards ($) (1)", "Total ($)"];
  const rows = [
    ["Jen-Hsun Huang\nPresident and Chief Executive Officer", "2025", "$1,500,000", "$25,000,000", "$34,000,000"],
    ["", "2026", "1,500,000", "27,000,000", "$36,343,830"],
    ["Colette M. Kress\nExecutive Vice President and Chief Financial Officer", "FY2026", "900,000", "11,250,000", "14,340,850"],
    ["Ajay K. Puri\nExecutive Vice President, Worldwide Field Operations", "2026", "900,000", "11,700,000", "14,777,327"],
    ["Another Executive", "2026", "500,000", "1,250,000", "2,646,000"],
  ];
  // The merged label is deliberately left blank in the second projected row.
  const rawHeader = columns.map((value, col) => [0, col, 1, 1, true, value]);
  const rawRows = rows.flatMap((row, rowIndex) => row.flatMap((value, col) => rowIndex === 1 && col === 0
    ? [] : [[rowIndex + 1, col, rowIndex === 0 && col === 0 ? 2 : 1, 1, false, value]]));
  const search = offlineHit().citation;
  return {
    filing: { cik: String(FILING.cik), accession: String(FILING.accession), filename: String(FILING.filename),
      version_id: String(FILING.version_id), form: String(FILING.form), url: String(FILING.url), block: String(FILING.block) },
    searchCitation: { ...search, version_id: String(search.version_id), url: search.source.url, block_id: "b00690" },
    path: "mcp",
    block: {
      ...offlineBlock(),
      citation: { version_id: String(FILING.version_id), block_id: String(FILING.block) },
      section_path: ["Executive Compensation", "Summary Compensation Table"],
      table: { columns, rows, unit: "USD" as string | null, scale: null as string | null, scale_text: null as string | null,
        continued_by: null as string | null, continuation_of: null as string | null, header_rows: 1,
        header_evidence: "th", cells: [...rawHeader, ...rawRows], row_locations: rows.map((_, i) => ({ row: i + 1, page: 55, xpath: null })) },
    },
  };
}

export const compensationDocument = () => offlineDocument(compensationFixture().block);

// Synthetic values (apart from the three oracle totals) in the observed live layout.
export function groupedCompensationFixture() {
  const fixture = compensationFixture();
  fixture.block.section_path = ["Summary Compensation Table for Fiscal 2026, 2025, and 2024"];
  const table = fixture.block.table;
  table.columns = ["Name and Principal Position", "Fiscal Year", "Salary ($)", "Stock Awards ($) (1)",
    "Non-Equity Incentive Plan Compensation ($) (2)", "All Other Compensation ($)", "All Other Compensation ($)", "Total ($) (3)"];
  table.rows = [
    ["Jen-Hsun Huang", "President and CEO", "36,343,830"],
    ["Colette M. Kress", "EVP and CFO", "14,340,850"],
    ["Ajay K. Puri", "EVP, Worldwide Field Operations", "14,777,327"],
    ["Another Executive", "EVP, Operations", "2,646,000"],
  ].flatMap(([name, title, total]) => [
    [name, "2026", "1,000", "12,000", "3,000", "400", "(4)", total],
    [title, "2025", "1,000", "11,000", "2,000", "300", "(4)", "14,300"],
    ["", "2024", "1,000", "8,000", "2,000", "200", "(5)", "11,200"],
  ]);
  table.header_rows = 2;
  table.header_evidence = "rows_above_first_value";
  table.cells = table.rows.flatMap((row, i) => row.map((text, col) => [i + 2, col, 1, 1, false, text]));
  table.row_locations = table.rows.map((_, i) => ({ row: i + 2, page: 55, xpath: null }));
  return fixture;
}
