import { FILING, isFilingSearchUrl } from "./filing-evidence.ts";

const fiscalYear = 2026;
const executives = [
  { name: "Jensen Huang", aliases: ["jensen huang", "jen-hsun huang"] },
  { name: "Colette Kress", aliases: ["colette kress", "colette m. kress", "colette m kress"] },
  { name: "Ajay Puri", aliases: ["ajay puri", "ajay k. puri", "ajay k puri"] },
] as const;

type Executive = typeof executives[number]["name"];
export type VerifiedAnswer = {
  kind: "verified";
  issuer: "NVIDIA";
  fiscalYear: typeof fiscalYear;
  currency: "USD";
  rows: ReadonlyArray<{ name: Executive; dollars: number }>;
  source: typeof FILING;
  path: "mcp" | "rest";
};
export type RefusedAnswer = { kind: "refused"; reason: string };
export type CompensationAnswer = VerifiedAnswer | RefusedAnswer;

const reasons = {
  source: "The evidence does not match the pinned NVIDIA proxy and table block.",
  measure: "The evidence is not the Summary Compensation Table with an unambiguous Total column.",
  units: "The table does not establish amounts in unscaled U.S. dollars.",
  period: "A compensation row has an ambiguous or missing fiscal year.",
  duplicate: "The table contains duplicate rows for an executive and fiscal year.",
  amount: "A requested Total could not be read as an exact dollar amount.",
  incomplete: "The table is incomplete or does not contain all three FY2026 executive rows.",
} as const;
class RejectedTable extends Error {}
const refuse = (code: keyof typeof reasons): never => { throw new RejectedTable(reasons[code]); };

function record(value: unknown): Record<string, unknown> | undefined {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return;
  return value as Record<string, unknown>;
}
function strings(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(cell => typeof cell === "string");
}
const clean = (value: string) => value.normalize("NFC").replace(/\s+/gu, " ").trim();
const label = (value: string) => clean(value).toLowerCase().replace(/\s*\(\d{1,2}\)$/u, "");
const role = /^(?:founder|president|(?:executive |senior )?vice president|chief|ceo|cfo|evp)\b/u;
const multiYearTitle = "summary compensation table for fiscal 2026, 2025, and 2024";
const groupYears = ["2026", "2025", "2024"] as const;

function nameOf(value: string): Executive | undefined {
  const name = label(value).replace(/[‐‑]/gu, "-");
  for (const { name: executive, aliases } of executives) {
    for (const alias of aliases) {
      if (name === alias) return executive;
      if (!name.startsWith(alias)) continue;
      // The filing may include an executive's title in the same source cell.
      const suffix = name.slice(alias.length);
      if (/^(?:\s*\(\d{1,2}\))?[\s,;]+/u.test(suffix) && role.test(suffix.replace(/^(?:\s*\(\d{1,2}\))?[\s,;]+/u, ""))) {
        return executive;
      }
    }
  }
}

function column(columns: string[], matches: (value: string) => boolean, code: "measure" | "period" = "measure") {
  const indices = columns.flatMap((cell, index) => matches(label(cell)) ? [index] : []);
  return indices.length === 1 ? indices[0] : refuse(code);
}

const plainDollars = /^(?:\$|usd|(?:u\.?s\.?\s+)?dollars|amounts\s+in\s+(?:u\.?s\.?\s+)?dollars)$/iu;
const dollarHeader = /^(?:total|total compensation)\s*(?:\(([^()]+)\)|(\$))?$/u;
function requireDollars(table: Record<string, unknown>, totalHeader: string) {
  const unit = table.unit;
  const scale = table.scale;
  const scaleText = table.scale_text;
  const heading = dollarHeader.exec(label(totalHeader));
  const inHeading = heading?.[1] ?? heading?.[2];
  if ((unit != null && (typeof unit !== "string" || unit.toUpperCase() !== "USD")) ||
      (scale != null && scale !== "dollars") ||
      (scaleText != null && (typeof scaleText !== "string" || !plainDollars.test(clean(scaleText).replace(/^\((.*)\)$/u, "$1")))) ||
      (inHeading != null && !plainDollars.test(inHeading)) ||
      (unit == null && !inHeading && scaleText == null)) refuse("units");
}

/** Resolve blanks only when raw source cells prove a row span. Never forward-fill a missing name or year. */
function labelReader(table: Record<string, unknown>, rows: string[][]) {
  const cells = table.cells;
  const locations = table.row_locations;
  if (cells == null && locations == null) return (row: number, col: number) => rows[row][col];
  if (!Array.isArray(cells) || cells.length > 12_000 || !Array.isArray(locations) || locations.length !== rows.length) {
    return refuse("incomplete");
  }
  let previousSourceRow = -1;
  const sourceRows = locations.map(loc => {
    const sourceRow = record(loc)?.row;
    if (typeof sourceRow !== "number" || !Number.isSafeInteger(sourceRow) || sourceRow <= previousSourceRow) {
      return refuse("incomplete");
    }
    previousSourceRow = sourceRow;
    return sourceRow;
  });
  const sourceToRow = new Map(sourceRows.map((sourceRow, row) => [sourceRow, row]));
  const occurrences = new Map<number, Map<string, number>>();
  const spans: { source: number; end: number; index: number; text: string }[] = [];
  for (const cell of cells) {
    if (!Array.isArray(cell) || cell.length !== 6) return refuse("incomplete");
    const [source, col, rowSpan, colSpan, header, value] = cell;
    if (![source, col, rowSpan, colSpan].every(Number.isSafeInteger) || source < 0 || col < 0 ||
        rowSpan < 1 || rowSpan > 200 || colSpan < 1 || colSpan > 200 || typeof header !== "boolean" || typeof value !== "string") {
      return refuse("incomplete");
    }
    const index = sourceToRow.get(source);
    if (index === undefined) continue;
    const text = clean(value);
    if (!text) continue;
    const counts = occurrences.get(source) ?? new Map<string, number>();
    counts.set(text, (counts.get(text) ?? 0) + 1);
    occurrences.set(source, counts);
    if (rowSpan > 1) spans.push({ source, end: source + rowSpan, index, text });
  }
  return (row: number, col: number): string => {
    if (rows[row][col]) return rows[row][col];
    const source = sourceRows[row];
    const candidates = spans.filter(span => span.source < source && source < span.end &&
      rows[span.index][col] === span.text && occurrences.get(span.source)?.get(span.text) === 1 &&
      rows[span.index].filter(value => value === span.text).length === 1);
    if (candidates.length > 1) return refuse("incomplete");
    return candidates[0]?.text ?? "";
  };
}

function exactDollars(cell: string): number {
  if (!/^\$?\s*(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.00)?$/u.test(cell)) return refuse("amount");
  const amount = Number(cell.replace(/[$,\s]/gu, ""));
  return Number.isSafeInteger(amount) ? amount : refuse("amount");
}

function parse(input: unknown): VerifiedAnswer {
  const evidence = record(input);
  const filing = record(evidence?.filing);
  const search = record(evidence?.searchCitation);
  const block = record(evidence?.block);
  const citation = record(block?.citation);
  if (!evidence || (evidence.path !== "mcp" && evidence.path !== "rest") || !filing || !search || !block || !citation ||
      Object.entries(FILING).some(([field, value]) => filing[field] !== value) ||
      search.version_id !== filing.version_id || search.accession !== filing.accession || search.filename !== filing.filename ||
      !isFilingSearchUrl(search.url) || (search.block_id !== "b00690" && search.block_id !== FILING.block) ||
      block.id !== FILING.block || citation.block_id !== block.id || citation.version_id !== search.version_id) {
    return refuse("source");
  }
  const table = record(block.table);
  if (block.kind !== "table" || block.truncated === true || !table || table.truncated === true || table.continuation_of != null || table.continued_by != null) {
    return refuse("incomplete");
  }
  const section = strings(block.section_path) ? block.section_path.at(-1) : undefined;
  const title = table.caption ?? section;
  const grouped = typeof title === "string" && label(title) === multiYearTitle;
  if (!grouped && (typeof title !== "string" || !/^(?:fiscal\s+2026\s+|2026\s+)?summary compensation table(?:\s+(?:for\s+)?fiscal\s+(?:year\s+)?2026)?$/u.test(label(title)))) {
    return refuse("measure");
  }
  if (!strings(table.columns) || table.columns.length < 3 || table.columns.length > 80 ||
      !Array.isArray(table.rows) || table.rows.length < executives.length || table.rows.length > 1_000) {
    return refuse("incomplete");
  }
  const columns = table.columns;
  const rows = table.rows.map((row: unknown) => strings(row) && row.length === columns.length ? row.map(clean) : refuse("incomplete"));
  const nameCol = column(columns, value => /^(?:name(?: and (?:principal )?position)?|named executive officer|executive)$/u.test(value));
  const yearCol = column(columns, value => /^(?:fiscal\s+)?year$/u.test(value), "period");
  const totalCol = column(columns, value => dollarHeader.test(value));
  requireDollars(table, columns[totalCol]);
  const readLabel = labelReader(table, rows);
  const seen = new Set<string>();
  const amounts = new Map<Executive, number>();
  let groupPosition = 0;
  let groupName = "";
  for (const [index, row] of rows.entries()) {
    if (row.every((value, col) => col === nameCol || !value)) {
      if (nameOf(row[nameCol])) return refuse("period");
      continue;
    }
    let nameCell = readLabel(index, nameCol);
    const year = /^(?:(?:fy|fiscal(?: year)?)\s*)?((?:19|20)\d{2})$/u.exec(label(readLabel(index, yearCol)))?.[1];
    if (!year) return refuse("period");
    // The pinned proxy writes each name on its 2026 row, the title on 2025,
    // and a blank label on 2024. Only inherit inside that exact fiscal group.
    if (grouped) {
      if (year !== groupYears[groupPosition]) return refuse("period");
      if (groupPosition === 0) {
        if (!nameCell || role.test(label(nameCell))) return refuse("incomplete");
        groupName = nameCell;
      } else if (nameCell && !role.test(label(nameCell)) && label(nameCell) !== label(groupName)) {
        return refuse("incomplete");
      }
      nameCell = groupName;
      groupPosition = (groupPosition + 1) % groupYears.length;
    }
    if (!nameCell) return refuse("incomplete");
    const name = nameOf(nameCell);
    if (!name) continue;
    const key = `${name}:${year}`;
    if (seen.has(key)) return refuse("duplicate");
    seen.add(key);
    if (year === String(fiscalYear)) amounts.set(name, exactDollars(row[totalCol]));
  }
  if (groupPosition !== 0) return refuse("incomplete");
  const verified = executives.map(({ name }) => ({ name, dollars: amounts.get(name) ?? refuse("incomplete") }));
  return { kind: "verified", issuer: "NVIDIA", fiscalYear, currency: "USD", rows: verified, source: FILING, path: evidence.path };
}

export function verifyCompensation(input: unknown): CompensationAnswer {
  try { return parse(input); }
  catch (error) {
    if (error instanceof RejectedTable) return { kind: "refused", reason: error.message };
    throw error;
  }
}
