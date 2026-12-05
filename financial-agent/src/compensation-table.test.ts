import assert from "node:assert/strict";
import { test } from "node:test";
import { verifyCompensation } from "./compensation-table.ts";
import { compensationFixture, groupedCompensationFixture } from "./compensation-fixture.ts";
import { FILING } from "./filing-evidence.ts";

const verifiedRows = [
  { name: "Jensen Huang", dollars: 36_343_830 },
  { name: "Colette Kress", dollars: 14_340_850 },
  { name: "Ajay Puri", dollars: 14_777_327 },
];

test("reads the reported Total, not salary, awards or a prior-year row; joins the source citation", () => {
  const result = verifyCompensation(compensationFixture());
  assert.deepEqual(result, { kind: "verified", issuer: "NVIDIA", fiscalYear: 2026, currency: "USD", rows: verifiedRows, source: FILING, path: "mcp" });
  const changed = compensationFixture();
  changed.block.table.rows[2][4] = "$14,340,851";
  const result2 = verifyCompensation(changed);
  assert.equal(result2.kind === "verified" && result2.rows[1].dollars, 14_340_851);
});

test("supports source-proven spans in either the executive or fiscal-year column", () => {
  const fixture = compensationFixture();
  const { rows, cells } = fixture.block.table;
  rows[3][1] = "";
  cells.find(cell => cell[0] === 3 && cell[1] === 1)![2] = 2;
  fixture.block.table.cells = cells.filter(cell => cell[0] !== 4 || cell[1] !== 1);
  const answer = verifyCompensation(fixture);
  assert.deepEqual(answer.kind === "verified" && answer.rows, verifiedRows);

  fixture.block.table.cells.find(cell => cell[0] === 3 && cell[1] === 1)![2] = 1;
  assert.deepEqual(verifyCompensation(fixture), { kind: "refused", reason: "A compensation row has an ambiguous or missing fiscal year." });
});

test("reads the live-layout fiscal groups without treating the title or footnote column as a name or total", () => {
  const fixture = groupedCompensationFixture();
  const answer = verifyCompensation(fixture);
  assert.deepEqual(answer.kind === "verified" && answer.rows, verifiedRows);

  const duplicateYear = groupedCompensationFixture();
  duplicateYear.block.table.rows[1][1] = "2026";
  assert.equal(verifyCompensation(duplicateYear).kind, "refused");

  const missingName = groupedCompensationFixture();
  missingName.block.table.rows[3][0] = "";
  assert.equal(verifyCompensation(missingName).kind, "refused");

  fixture.block.table.rows[1][0] = "A Different Executive";
  assert.equal(verifyCompensation(fixture).kind, "refused");
});

type Fixture = ReturnType<typeof compensationFixture>;
test("rejects unusable sources, missing rows, ambiguous labels, duplicate rows and wrong units", () => {
  const cases: [string, (fixture: Fixture) => void][] = [
    ["wrong filing", f => { f.filing.accession = "other"; }],
    ["wrong form", f => { f.filing.form = "10-K"; }],
    ["wrong issuer", f => { f.filing.cik = "320193"; }],
    ["wrong filing origin", f => { f.filing.url = "https://example.com/nvda-20260512.htm"; }],
    ["foreign search citation URL", f => { f.searchCitation.url = "https://example.com/false.htm"; }],
    ["search/version mismatch", f => { f.searchCitation.version_id = "other"; }],
    ["block/citation mismatch", f => { f.block.citation.block_id = "b00690"; }],
    ["incomplete selection", f => { f.block.table.continued_by = "b00693"; }],
    ["missing requested executive", f => { f.block.table.rows[3][0] = "Unrelated Person"; }],
    ["malformed row width", f => { f.block.table.rows[1].pop(); }],
    ["malformed raw span data", f => { f.block.table.cells[0][2] = 0; }],
    ["unsupported blank name", f => { f.block.table.cells.find(cell => cell[0] === 1 && cell[1] === 0)![2] = 1; }],
    ["wrong measure in section", f => { f.block.section_path[1] = "Pay Versus Performance"; }],
    ["wrong measure in header", f => { f.block.table.columns[4] = "Compensation Actually Paid"; }],
    ["ambiguous Total", f => { f.block.table.columns[3] = "Total ($)"; }],
    ["ambiguous Year", f => { f.block.table.columns[3] = "Year"; }],
    ["invalid fiscal year", f => { f.block.table.rows[1][1] = "2025–2026"; }],
    ["wrong period", f => { f.block.table.rows[2][1] = "FY2025"; }],
    ["duplicate alias and year", f => { f.block.table.rows[4] = ["Jensen Huang", "FY2026", "0", "0", "8"]; }],
    ["missing currency", f => { f.block.table.unit = null; f.block.table.columns[4] = "Total"; }],
    ["contradictory currency", f => { f.block.table.unit = "CAD"; }],
    ["scaled table", f => { f.block.table.scale = "thousands"; }],
    ["scaled heading", f => { f.block.table.columns[4] = "Total ($ in millions)"; }],
    ["scaled label", f => { f.block.table.scale_text = "Amounts in thousands"; }],
    ["ambiguous amount", f => { f.block.table.rows[2][4] = "$14,340,850 or $14,000,000"; }],
    ["unsafe precision", f => { f.block.table.rows[2][4] = "9,007,199,254,740,993"; }],
  ];
  for (const [description, mutate] of cases) {
    const fixture = compensationFixture();
    mutate(fixture);
    assert.equal(verifyCompensation(fixture).kind, "refused", description);
  }
});
